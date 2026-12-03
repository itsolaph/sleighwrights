// Rate limits, all in memory and all with an injectable clock so the tests can
// drive them without timers. One instance owns every room, so in-memory
// buckets are the whole story: there is no other instance to coordinate with.

/** A classic token bucket: holds up to `burst` tokens, refills `perSec` a second. */
export class TokenBucket {
  readonly burst: number;
  readonly perSec: number;
  tokens: number;
  at: number;
  constructor(burst: number, perSec: number, now = Date.now()) {
    this.burst = burst;
    this.perSec = perSec;
    this.tokens = burst;
    this.at = now;
  }

  private refill(now: number) {
    if (now > this.at) {
      this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.perSec);
      this.at = now;
    }
  }

  /** Is there at least `n` in the bucket right now? Takes nothing. */
  peek(now = Date.now(), n = 1): boolean {
    this.refill(now);
    return this.tokens >= n;
  }

  /** Take `n` tokens if there are enough. */
  take(now = Date.now(), n = 1): boolean {
    this.refill(now);
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }

  /** Back to full: nothing has happened for long enough to forget this key. */
  idle(now = Date.now()): boolean {
    this.refill(now);
    return this.tokens >= this.burst;
  }
}

// ---------- per socket ----------

/** Every message a socket sends costs one token from here. */
export const SOCKET_BURST = 40;
export const SOCKET_PER_SEC = 30; // inputs arrive at most 20/s, plus a ping every few seconds
/** Seat changes and "fly again" also cost one of these: they make the room broadcast. */
export const ACTION_BURST = 3;
export const ACTION_PER_SEC = 0.5;
/** Every dropped message costs one of these. Run out and the socket is closed. */
export const ABUSE_BURST = 60;
export const ABUSE_PER_SEC = 10;
/** Largest message we accept from a client, in characters. The real ones are under 100. */
export const MAX_FRAME = 1024;

export type Verdict = "ok" | "drop" | "close";

const ACTIONS = new Set(["seat", "again"]);

export class SocketLimiter {
  readonly messages: TokenBucket;
  readonly actions: TokenBucket;
  readonly abuse: TokenBucket;
  dropped = 0;
  constructor(now = Date.now()) {
    this.messages = new TokenBucket(SOCKET_BURST, SOCKET_PER_SEC, now);
    this.actions = new TokenBucket(ACTION_BURST, ACTION_PER_SEC, now);
    this.abuse = new TokenBucket(ABUSE_BURST, ABUSE_PER_SEC, now);
  }

  /** Charge for one raw frame, before it is parsed. */
  frame(size: number, now = Date.now()): Verdict {
    if (size > MAX_FRAME) return "close";
    return this.messages.take(now) ? "ok" : this.drop(now);
  }

  /** Charge the extra cost of a parsed message type (seat changes, fly again). */
  kind(type: unknown, now = Date.now()): Verdict {
    if (typeof type === "string" && ACTIONS.has(type) && !this.actions.take(now)) return this.drop(now);
    return "ok";
  }

  private drop(now: number): Verdict {
    this.dropped++;
    return this.abuse.take(now) ? "drop" : "close";
  }
}

// ---------- per IP ----------

/** Room creation: a handful at once, then one every 6 seconds. */
export const CREATE_BURST = 10;
export const CREATE_PER_SEC = 1 / 6;
/** Looking a room up by code (HTTP or a WebSocket join): generous, it's cheap when it hits. */
export const LOOKUP_BURST = 30;
export const LOOKUP_PER_SEC = 1;
/** Looking up a code that doesn't exist: this is what guessing costs. */
export const MISS_BURST = 10;
export const MISS_PER_SEC = 1 / 30;

export class IpLimiter {
  private buckets = new Map<string, TokenBucket>();
  private prunedAt: number;
  readonly burst: number;
  readonly perSec: number;
  readonly maxKeys: number;
  constructor(burst: number, perSec: number, maxKeys = 10_000, now = Date.now()) {
    this.burst = burst;
    this.perSec = perSec;
    this.maxKeys = maxKeys;
    this.prunedAt = now;
  }

  private bucket(ip: string, now: number): TokenBucket {
    let b = this.buckets.get(ip);
    if (!b) {
      b = new TokenBucket(this.burst, this.perSec, now);
      this.buckets.set(ip, b);
    }
    return b;
  }

  take(ip: string, now = Date.now()): boolean {
    this.prune(now);
    return this.bucket(ip, now).take(now);
  }

  peek(ip: string, now = Date.now()): boolean {
    const b = this.buckets.get(ip);
    return b ? b.peek(now) : true;
  }

  get size() {
    return this.buckets.size;
  }

  /** Forget keys whose bucket has refilled; never hold more than maxKeys. */
  prune(now = Date.now(), force = false) {
    if (!force && now - this.prunedAt < 60_000 && this.buckets.size < this.maxKeys) return;
    this.prunedAt = now;
    for (const [ip, b] of this.buckets) if (b.idle(now)) this.buckets.delete(ip);
    // Still too many (a flood of fresh addresses): drop the oldest keys.
    for (const ip of this.buckets.keys()) {
      if (this.buckets.size < this.maxKeys) break;
      this.buckets.delete(ip);
    }
  }
}

/** The caller's address, as Netlify reports it. */
export function clientIp(req: Request): string {
  const nf = req.headers.get("x-nf-client-connection-ip")?.trim();
  if (nf) return nf.slice(0, 64);
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff.slice(0, 64);
  return "local";
}

export const limits = {
  create: new IpLimiter(CREATE_BURST, CREATE_PER_SEC),
  lookup: new IpLimiter(LOOKUP_BURST, LOOKUP_PER_SEC),
  miss: new IpLimiter(MISS_BURST, MISS_PER_SEC),
};

/** Per-room cap on seat broadcasts, whoever asks. */
export const ROOM_SEAT_BURST = 6;
export const ROOM_SEAT_PER_SEC = 1;
