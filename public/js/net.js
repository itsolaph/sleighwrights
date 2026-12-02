// WebSocket link to the one server process, with reconnect and a snapshot buffer.

const TICK_MS = 1000 / 30;
const BACKOFF = [1000, 2000, 4000];
const MAX_TRIES = 8;

export class Link extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.params = null;
    this.code = null;
    this.seat = null;
    this.tries = 0;
    this.closedByUs = false;
    this.ping = null;
    this.pingTimer = 0;
    this.retryTimer = 0;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  connect(params) {
    this.params = params;
    this.closedByUs = false;
    this.tries = 0;
    this.open();
  }

  open() {
    clearTimeout(this.retryTimer);
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const p = { ...this.params };
    // After the first welcome, always rejoin the same room and seat.
    if (this.code) {
      delete p.create;
      p.room = this.code;
      if (this.seat) p.seat = this.seat;
    }
    const ws = new WebSocket(`${proto}//${location.host}/api/ws?${new URLSearchParams(p)}`);
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0;
      this.emit("status", { state: "open" });
      this.sendPing();
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.sendPing(), 2000);
    };
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.type === "pong") {
        const rtt = performance.now() - msg.id;
        this.ping = this.ping == null ? rtt : this.ping * 0.7 + rtt * 0.3;
        this.emit("ping", this.ping);
        return;
      }
      if (msg.type === "welcome") {
        this.code = msg.code;
        this.seat = msg.seat;
      }
      if (msg.type === "seat") this.seat = msg.seat;
      if (msg.type === "gone") this.closedByUs = true;
      this.emit(msg.type, msg);
    };
    ws.onclose = (e) => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      if (this.closedByUs || e.code === 4004 || e.code === 4003 || e.code === 4000) {
        this.emit("status", { state: "closed", code: e.code });
        return;
      }
      if (this.tries >= MAX_TRIES) {
        this.emit("status", { state: "lost" });
        return;
      }
      // 1012: the instance is restarting, so come straight back. Otherwise back off.
      const delay = e.code === 1012 && this.tries === 0 ? 0 : BACKOFF[Math.min(this.tries, BACKOFF.length - 1)];
      this.tries++;
      this.emit("status", { state: "reconnecting", delay, code: e.code });
      this.retryTimer = setTimeout(() => this.open(), delay);
    };
  }

  retry() {
    this.tries = 0;
    this.closedByUs = false;
    this.open();
  }

  sendPing() {
    this.send({ type: "ping", id: performance.now() });
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.closedByUs = true;
    clearInterval(this.pingTimer);
    clearTimeout(this.retryTimer);
    this.ws?.close(1000);
    this.ws = null;
    this.code = null;
    this.seat = null;
  }
}

/** Keeps recent snapshots and answers "where was the sleigh ~100 ms ago". */
export class SnapBuffer {
  constructor(delayMs = 100) {
    this.delayTicks = delayMs / TICK_MS;
    this.snaps = [];
    this.offset = null; // server tick minus local tick clock
    this.flight = -1;
  }

  push(s) {
    if (s.f !== this.flight) {
      this.snaps = [];
      this.flight = s.f;
    }
    const localTicks = performance.now() / TICK_MS;
    const o = s.k - localTicks;
    if (this.offset == null || Math.abs(o - this.offset) > 30) this.offset = o;
    else this.offset += (o - this.offset) * (o > this.offset ? 0.3 : 0.04);
    this.snaps.push(s);
    if (this.snaps.length > 40) this.snaps.shift();
  }

  get latest() {
    return this.snaps[this.snaps.length - 1] ?? null;
  }

  renderTick(now = performance.now()) {
    return now / TICK_MS + (this.offset ?? 0) - this.delayTicks;
  }

  sample(now = performance.now()) {
    const n = this.snaps.length;
    if (!n) return null;
    const rt = this.renderTick(now);
    let a = this.snaps[0];
    if (rt <= a.k) return { ...a, rt };
    for (let i = 1; i < n; i++) {
      const b = this.snaps[i];
      if (b.k >= rt) {
        const u = (rt - a.k) / (b.k - a.k || 1);
        // A landing snaps the sleigh onto the roof: don't smear across phase changes.
        if (a.ph !== b.ph) return { ...(u < 0.5 ? a : b), rt };
        return {
          ...b, rt,
          x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u,
          vx: a.vx + (b.vx - a.vx) * u, vy: a.vy + (b.vy - a.vy) * u,
          r: a.r + (b.r - a.r) * u, b: a.b + (b.b - a.b) * u,
          t: a.t + (b.t - a.t) * u,
        };
      }
      a = b;
    }
    // Ran past the newest snapshot: extrapolate briefly, then hold.
    const ahead = Math.min(rt - a.k, 3) / 30;
    if (a.ph !== "flying") return { ...a, rt };
    return { ...a, rt, x: a.x + a.vx * ahead, y: a.y + a.vy * ahead };
  }
}
