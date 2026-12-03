// Rooms live in this process's memory. One server instance owns every sleigh,
// steps them all from one 30 Hz loop, and broadcasts snapshots at 15 Hz.
// Every couple of seconds each live room is also written to Netlify Blobs, so
// if the platform swaps the instance, the next one picks the flight back up.

import type { WebSocket } from "@netlify/server";
import { getStore } from "@netlify/blobs";
import * as sim from "./sim.ts";
import { ROOM_SEAT_BURST, ROOM_SEAT_PER_SEC, TokenBucket } from "./limits.ts";
import { addToBoard, buildReceipt, newReceiptId, saveReceipt, type CrewEntry, type HumanStats, type Receipt } from "./receipts.ts";

export type Seat = "reins" | "brake" | "spectator";

interface Member {
  cid: string;
  name: string;
  seat: Seat;
  socket: WebSocket | null;
  r: number;
  b: number;
  bucket: number; // input rate limiter tokens
  bucketAt: number;
}

const CODE_LETTERS = "ACDEFGHJKMNPQRTWXY"; // no I/L/O/B/S/Z/U/V lookalikes
const MAX_SOCKETS = 10; // 2 seats + 8 spectators
const MAX_ROOMS = 300;
const EMPTY_ROOM_TTL = 10 * 60 * 1000;
const TICK_MS = 1000 / sim.TICK_HZ;
const SAVE_EVERY_MS = 2000;
/** At most this many Blobs writes start per save window; the rest wait their turn. */
export const MAX_WRITES_PER_WINDOW = 8;
export const SAVE_MAX_AGE = 15 * 60 * 1000;
export const SAVE_ENDED_MAX_AGE = 2 * 60 * 1000;
const RESTORED_FRESH_MS = 10_000;

export const ELF_NAMES = [
  "Pip", "Juniper", "Tinsel", "Bramble", "Clementine", "Fennel", "Holly", "Marzipan",
  "Nutmeg", "Quill", "Sprocket", "Thimble", "Wick", "Ember", "Pudding", "Clove",
];

/** Four letters that name this server process, so a swap is visible. */
export const INSTANCE = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");

export const stats = {
  flights: 0,
  measuredHz: sim.TICK_HZ,
  startedAt: Date.now(),
  restored: 0,
};

const rooms = new Map<string, Room>();

export function cleanName(raw: string | null | undefined): string {
  const n = (raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 16);
  return n || ELF_NAMES[Math.floor(Math.random() * ELF_NAMES.length)];
}

function newSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0] >>> 0;
}

function newCode(): string {
  for (let tries = 0; tries < 50; tries++) {
    let c = "";
    for (const b of crypto.getRandomValues(new Uint8Array(4))) c += CODE_LETTERS[b % CODE_LETTERS.length];
    if (!rooms.has(c)) return c;
  }
  throw new Error("no free room codes");
}

const send = (ws: WebSocket | null, msg: unknown) => {
  if (ws && ws.readyState === 1) ws.send(typeof msg === "string" ? msg : JSON.stringify(msg));
};

// ---------- room snapshots in Blobs ----------

export interface SavedRoom {
  v: 1;
  code: string;
  flight: number;
  seed: number;
  tick: number;
  state: sim.SimState;
  members: { cid: string; name: string; seat: Seat }[];
  humanBrakeTicks: number;
  autoBrakeTicks: number;
  crewLog: CrewEntry[];
  stats: HumanStats[];
  receipt: Receipt | null;
  savedAt: number;
}

/** The bits of a Blobs store the room snapshots use. Swappable for tests. */
export interface RoomStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: SavedRoom): Promise<void>;
  delete(key: string): Promise<void>;
}

const blobsRoomStore: RoomStore = {
  async get(key) {
    return getStore({ name: "rooms", consistency: "strong" }).get(key, { type: "json" });
  },
  async set(key, value) {
    await getStore({ name: "rooms", consistency: "strong" }).setJSON(key, value);
  },
  async delete(key) {
    await getStore({ name: "rooms", consistency: "strong" }).delete(key);
  },
};

let roomStore: RoomStore = blobsRoomStore;
export function setRoomStore(store: RoomStore | null) {
  roomStore = store ?? blobsRoomStore;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Is this a room snapshot we can safely fly from? */
export function validSaved(x: unknown, code: string, now = Date.now()): x is SavedRoom {
  if (!x || typeof x !== "object") return false;
  const s = x as Partial<SavedRoom>;
  if (s.v !== 1 || s.code !== code || !isNum(s.seed) || !isNum(s.tick) || !isNum(s.flight) || !isNum(s.savedAt)) return false;
  if (!Array.isArray(s.members) || !Array.isArray(s.crewLog) || !Array.isArray(s.stats)) return false;
  const st = s.state as Partial<sim.SimState> | undefined;
  if (!st || typeof st !== "object" || !isNum(st.x) || !isNum(st.y) || !isNum(st.t) || !Array.isArray(st.deliveries) || st.deliveries.length !== 3) return false;
  if (!["countdown", "flying", "unloading", "ended"].includes(st.phase as string)) return false;
  const age = now - s.savedAt;
  if (age > SAVE_MAX_AGE || age < -60_000) return false;
  if (st.phase === "ended" && age > SAVE_ENDED_MAX_AGE) return false;
  return true;
}

function newStats(name: string, seat: "reins" | "brake"): HumanStats {
  return { name, seat, presses: 0, heldTicks: 0, late: 0, climbs: 0, dives: 0, bumps: 0, lastB: 0, lastR: 0 };
}

export class Room {
  code: string;
  members = new Map<string, Member>();
  flight = 0;
  seed = 0;
  world!: sim.World;
  state!: sim.SimState;
  tick = 0;
  events: unknown[] = [];
  humanBrakeTicks = 0;
  autoBrakeTicks = 0;
  crewLog = new Map<string, CrewEntry>();
  human = new Map<string, HumanStats>();
  receipt: Receipt | null = null;
  emptySince = 0;
  createdAt = Date.now();
  restoredAt = 0;
  /** What the last successful write said, so an unchanged room is never written again. */
  savedKey: string | null = null;
  saving = false;
  /** Seat changes make the room broadcast, so the room caps them too. */
  seatLimit = new TokenBucket(ROOM_SEAT_BURST, ROOM_SEAT_PER_SEC);

  constructor(code: string, seed?: number) {
    this.code = code;
    this.newFlight(seed);
  }

  newFlight(seed?: number) {
    this.flight++;
    this.seed = seed ?? newSeed();
    this.world = sim.makeWorld(this.seed);
    this.state = sim.initialState(this.world);
    this.humanBrakeTicks = 0;
    this.autoBrakeTicks = 0;
    this.crewLog.clear();
    this.human.clear();
    this.receipt = null;
    for (const m of this.members.values()) {
      m.r = 0;
      m.b = 0;
    }
  }

  holder(seat: "reins" | "brake"): Member | null {
    for (const m of this.members.values()) if (m.seat === seat && m.socket) return m;
    return null;
  }

  connected(): Member[] {
    return [...this.members.values()].filter((m) => m.socket);
  }

  get paused(): boolean {
    return !this.holder("reins") && this.state.phase !== "ended";
  }

  /** Put a member in a seat. Seated players swap with each other; spectators only take free seats. */
  seat(m: Member, want: Seat): boolean {
    if (m.seat === want) return true;
    if (want === "spectator") {
      const was = m.seat;
      m.seat = "spectator";
      m.r = 0;
      m.b = 0;
      if (was === "brake") this.events.push({ e: "autopilot" });
      return true;
    }
    const other = this.holder(want);
    if (other && other !== m) {
      if (m.seat === "spectator") return false;
      other.seat = m.seat;
      other.r = 0;
      other.b = 0;
    }
    const was = m.seat;
    m.seat = want;
    m.r = 0;
    m.b = 0;
    if (other && other !== m) this.events.push({ e: "swap", a: m.name, b: other.name, seatA: want, seatB: other.seat });
    else if (want === "brake") this.events.push({ e: "brake-taken", name: m.name });
    else if (want === "reins") this.events.push({ e: "reins-taken", name: m.name });
    if (was === "brake" && !other) this.events.push({ e: "autopilot" });
    return true;
  }

  join(ws: WebSocket, cid: string, name: string, wantSeat: Seat | null): Member | null {
    const live = this.connected().filter((m) => m.cid !== cid).length;
    if (live >= MAX_SOCKETS) return null;
    let m = this.members.get(cid);
    if (m) {
      if (m.socket && m.socket !== ws) {
        try { m.socket.close(4000, "Opened in another tab"); } catch { /* already closed */ }
      }
      m.socket = ws;
      m.name = name;
    } else {
      m = { cid, name, seat: "spectator", socket: ws, r: 0, b: 0, bucket: 25, bucketAt: Date.now() };
      this.members.set(cid, m);
    }
    this.emptySince = 0;
    // Seat on (re)join: the seat they had, then the one they asked for, then any free seat.
    const prev = m.seat;
    m.seat = "spectator";
    const order: Seat[] = [];
    if (prev !== "spectator") order.push(prev);
    if (wantSeat && wantSeat !== "spectator") order.push(wantSeat);
    if (wantSeat !== "spectator") order.push("reins", "brake");
    for (const s of order) {
      if (s !== "spectator" && !this.holder(s)) {
        m.seat = s;
        break;
      }
    }
    this.events.push({ e: "join", name: m.name, seat: m.seat });
    if (m.seat === "brake" && this.state.phase !== "ended") this.events.push({ e: "brake-taken", name: m.name });
    send(ws, this.welcome(m));
    send(ws, deckFor(this));
    return m;
  }

  leave(ws: WebSocket) {
    for (const m of this.members.values()) {
      if (m.socket !== ws) continue;
      m.socket = null;
      m.r = 0;
      m.b = 0;
      this.events.push({ e: "leave", name: m.name, seat: m.seat });
      if (m.seat === "brake" && this.state.phase !== "ended") this.events.push({ e: "autopilot" });
    }
    if (this.connected().length === 0) this.emptySince = Date.now();
  }

  welcome(m: Member) {
    return {
      type: "welcome", code: this.code, cid: m.cid, name: m.name, seat: m.seat,
      flight: this.flight, world: this.world, receipt: this.receipt,
      restored: this.restoredAt > 0 && Date.now() - this.restoredAt < RESTORED_FRESH_MS,
    };
  }

  input(m: Member, msg: { r?: unknown; b?: unknown }) {
    const now = Date.now();
    m.bucket = Math.min(25, m.bucket + ((now - m.bucketAt) / 1000) * 25);
    m.bucketAt = now;
    if (m.bucket < 1) return;
    m.bucket -= 1;
    if (m.seat === "reins" && typeof msg.r === "number") m.r = Math.max(-1, Math.min(1, msg.r));
    if (m.seat === "brake" && typeof msg.b === "number") m.b = Math.max(0, Math.min(1, msg.b));
  }

  statsFor(name: string, seat: "reins" | "brake"): HumanStats {
    const key = `${name}|${seat}`;
    let st = this.human.get(key);
    if (!st) {
      st = newStats(name, seat);
      this.human.set(key, st);
    }
    return st;
  }

  step() {
    this.tick++;
    const s = this.state;
    if (this.paused) return;
    const reins = this.holder("reins");
    const brake = this.holder("brake");
    const r = reins ? reins.r : 0;
    const b = brake ? brake.b : sim.autopilotBrake(s, this.world);
    let rs: HumanStats | null = null;
    let bs: HumanStats | null = null;
    if (s.phase === "flying" || s.phase === "unloading") {
      if (brake) this.humanBrakeTicks++;
      else this.autoBrakeTicks++;
      if (reins) {
        this.crewLog.set(`${reins.name}|reins`, { name: reins.name, seat: "reins" });
        rs = this.statsFor(reins.name, "reins");
      }
      if (brake) {
        this.crewLog.set(`${brake.name}|brake`, { name: brake.name, seat: "brake" });
        bs = this.statsFor(brake.name, "brake");
      }
    }
    if (s.phase === "flying") {
      if (rs) {
        if (r > 0.35 && rs.lastR <= 0.35) rs.climbs++;
        if (r < -0.35 && rs.lastR >= -0.35) rs.dives++;
        rs.lastR = r;
      }
      if (bs) {
        if (b > 0.2 && bs.lastB <= 0.2) bs.presses++;
        if (b > 0.2) bs.heldTicks++;
        bs.lastB = b;
      }
    }
    const ev = sim.step(s, this.world, { r, b });
    for (const e of ev) {
      this.events.push(e);
      if ((e.e === "bounce" || e.e === "ground") && rs) rs.bumps++;
      if (e.e === "land" && e.touch === "thud" && bs) bs.late++;
      if (e.e === "end") this.finish();
    }
  }

  finish() {
    stats.flights++;
    const s = this.state;
    const crew = [...this.crewLog.values()];
    if (this.autoBrakeTicks > 0) crew.push({ name: "Autopilot", seat: "brake" });
    const receipt = buildReceipt({
      id: newReceiptId(), ts: Date.now(), flight: this.flight, time: s.t, reason: s.endReason ?? "time",
      crew, deliveries: s.deliveries, world: this.world, bounces: s.bounces,
      humanBrake: this.humanBrakeTicks / sim.TICK_HZ, autoBrake: this.autoBrakeTicks / sim.TICK_HZ,
      score: s.score, bestStreak: s.bestStreak, stats: [...this.human.values()], tickHz: sim.TICK_HZ,
    });
    this.receipt = receipt;
    this.broadcast(JSON.stringify({ type: "receipt", receipt }));
    // Persist in the background; the flight never waits for storage.
    void saveReceipt(receipt).then(() => addToBoard(receipt)).catch(() => {});
    void this.save();
  }

  snapshot(): string {
    const s = this.state;
    const reins = this.holder("reins");
    const brake = this.holder("brake");
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const snap = {
      type: "s",
      k: this.tick,
      f: this.flight,
      t: r1(s.t),
      ph: s.phase,
      cd: r1(s.cd),
      x: r1(s.x), y: r1(s.y), vx: r1(s.vx), vy: r1(s.vy),
      d: s.dir,
      r: Math.round(s.r * 100) / 100,
      b: Math.round(s.b * 100) / 100,
      ap: !brake,
      hold: this.paused ? "reins" : null,
      seats: { reins: reins?.name ?? null, brake: brake?.name ?? null, watching: this.connected().filter((m) => m.seat === "spectator").length },
      dl: s.deliveries.map((d) => d.outcome),
      sc: Math.round(s.score),
      st: s.streak,
      tg: s.deliveries.map((d) => (d.outcome === "missed" ? "missed" : d.touch)),
      ch: s.deliveries.map((d) => d.chimney),
      ev: this.events,
    };
    this.events = [];
    return JSON.stringify(snap);
  }

  broadcast(text: string) {
    for (const m of this.members.values()) send(m.socket, text);
  }

  // ---------- persistence ----------

  toSaved(now = Date.now()): SavedRoom {
    return {
      v: 1, code: this.code, flight: this.flight, seed: this.seed, tick: this.tick,
      state: structuredClone(this.state),
      members: [...this.members.values()].map((m) => ({ cid: m.cid, name: m.name, seat: m.seat })),
      humanBrakeTicks: this.humanBrakeTicks, autoBrakeTicks: this.autoBrakeTicks,
      crewLog: [...this.crewLog.values()],
      stats: [...this.human.values()].map((h) => ({ ...h })),
      receipt: this.receipt,
      savedAt: now,
    };
  }

  /**
   * Everything a snapshot holds except the clock fields. The tick counter
   * advances even while a room is paused, so it can't be the change test.
   */
  changeKey(): string {
    return JSON.stringify([
      this.flight, this.seed, this.state,
      [...this.members.values()].map((m) => [m.cid, m.name, m.seat]),
      this.humanBrakeTicks, this.autoBrakeTicks,
      [...this.crewLog.values()], [...this.human.values()], this.receipt?.id ?? null,
    ]);
  }

  /** Worth a write: someone is connected, nothing is in flight, and it changed. */
  needsSave(): boolean {
    return !this.saving && this.connected().length > 0 && this.changeKey() !== this.savedKey;
  }

  static fromSaved(saved: SavedRoom): Room {
    const room = new Room(saved.code, saved.seed);
    room.flight = saved.flight;
    room.tick = saved.tick;
    room.state = structuredClone(saved.state);
    room.humanBrakeTicks = saved.humanBrakeTicks;
    room.autoBrakeTicks = saved.autoBrakeTicks;
    for (const c of saved.crewLog) room.crewLog.set(`${c.name}|${c.seat}`, { name: c.name, seat: c.seat });
    for (const h of saved.stats) room.human.set(`${h.name}|${h.seat}`, { ...newStats(h.name, h.seat), ...h });
    room.receipt = saved.receipt ?? null;
    const now = Date.now();
    for (const m of saved.members) {
      if (typeof m.cid !== "string") continue;
      const seat: Seat = m.seat === "reins" || m.seat === "brake" ? m.seat : "spectator";
      room.members.set(m.cid, { cid: m.cid, name: cleanName(m.name), seat, socket: null, r: 0, b: 0, bucket: 25, bucketAt: now });
    }
    room.savedKey = room.changeKey(); // what's in Blobs already
    room.emptySince = now; // nobody is connected yet
    return room;
  }

  /** Write this room to Blobs. One write in flight per room; never throws. */
  async save(): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    const key = this.changeKey();
    try {
      await roomStore.set(this.code, this.toSaved());
      this.savedKey = key;
    } catch {
      /* Blobs unavailable: the room just won't survive a swap */
    } finally {
      this.saving = false;
    }
  }
}

// ---------- registry ----------

export function createRoom(): Room | null {
  if (rooms.size >= MAX_ROOMS) gc(true);
  if (rooms.size >= MAX_ROOMS) return null;
  const room = new Room(newCode());
  rooms.set(room.code, room);
  ensureLoop();
  return room;
}

export function getRoom(code: string): Room | undefined {
  return rooms.get(code.toUpperCase());
}

const restoring = new Map<string, Promise<Room | null>>();

/** Bring a room back from its last Blobs snapshot (after an instance swap). */
export function restoreRoom(raw: string): Promise<Room | null> {
  const code = raw.toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return Promise.resolve(null);
  const have = rooms.get(code);
  if (have) return Promise.resolve(have);
  let p = restoring.get(code);
  if (!p) {
    p = (async () => {
      try {
        if (rooms.size >= MAX_ROOMS) gc(true);
        if (rooms.size >= MAX_ROOMS) return null;
        const saved = await roomStore.get(code);
        if (!validSaved(saved, code)) return null;
        const again = rooms.get(code);
        if (again) return again;
        const room = Room.fromSaved(saved);
        room.restoredAt = Date.now();
        room.events.push({ e: "restored" });
        rooms.set(code, room);
        stats.restored++;
        ensureLoop();
        return room;
      } catch {
        return null;
      } finally {
        restoring.delete(code);
      }
    })();
    restoring.set(code, p);
  }
  return p;
}

/**
 * Pick up to `max` rooms that need a write, starting at `cursor` and wrapping,
 * so a busy night shares the writes out fairly. Pure: the caller does the I/O.
 */
export function planSaves(list: Room[], max: number, cursor: number): { picks: Room[]; cursor: number } {
  const picks: Room[] = [];
  const n = list.length;
  if (!n) return { picks, cursor: 0 };
  let next = cursor % n;
  for (let i = 0; i < n && picks.length < max; i++) {
    const at = (cursor + i) % n;
    if (list[at].needsSave()) {
      picks.push(list[at]);
      next = (at + 1) % n;
    }
  }
  return { picks, cursor: next };
}

let saveCursor = 0;

/** One periodic save window: write the rooms that changed, at most `max` of them. */
export function saveWindow(max = MAX_WRITES_PER_WINDOW): Room[] {
  const plan = planSaves([...rooms.values()], max, saveCursor);
  saveCursor = plan.cursor;
  for (const r of plan.picks) void r.save();
  return plan.picks;
}

/**
 * Save every room that changed and has someone connected, now (shutdown).
 * No per-window cap here: this is the last chance. Resolves after all writes
 * or the timeout.
 */
export async function saveAll(timeoutMs = 1500): Promise<void> {
  const all = Promise.all([...rooms.values()].map((r) => {
    r.saving = false; // a stale periodic write must not block the final one
    return r.needsSave() ? r.save() : undefined;
  }));
  await Promise.race([all, new Promise((res) => setTimeout(res, timeoutMs).unref?.())]);
}

export function roomCount() {
  return rooms.size;
}

export function allSockets(): number {
  let n = 0;
  for (const r of rooms.values()) n += r.connected().length;
  return n;
}

function gc(aggressive = false) {
  const now = Date.now();
  for (const [code, r] of rooms) {
    const ttl = aggressive ? 60_000 : EMPTY_ROOM_TTL;
    if (r.emptySince && now - r.emptySince > ttl) {
      rooms.delete(code);
      void roomStore.delete(code).catch(() => {});
    }
  }
}

export function deckFor(room: Room) {
  return {
    type: "deck",
    hz: Math.round(stats.measuredHz * 10) / 10,
    up: Math.floor(process.uptime()),
    flights: stats.flights,
    crew: room.connected().length,
    rooms: rooms.size,
    inst: INSTANCE,
    restored: stats.restored,
  };
}

// ---------- the one loop ----------

let loop: ReturnType<typeof setInterval> | null = null;
let last = 0;
let acc = 0;
let ticksInWindow = 0;
let windowStart = 0;
let lastDeck = 0;
let lastSave = 0;

function ensureLoop() {
  if (loop) return;
  last = performance.now();
  windowStart = last;
  lastSave = last;
  acc = 0;
  loop = setInterval(runLoop, 5);
}

/** For tests: stop the loop and forget every room. */
export function resetRooms() {
  if (loop) clearInterval(loop);
  loop = null;
  rooms.clear();
  restoring.clear();
  saveCursor = 0;
}

function runLoop() {
  const now = performance.now();
  acc += now - last;
  last = now;
  let n = 0;
  while (acc >= TICK_MS && n < 6) {
    acc -= TICK_MS;
    n++;
    ticksInWindow++;
    for (const room of rooms.values()) {
      room.step();
      if (room.tick % 2 === 0 && room.connected().length) room.broadcast(room.snapshot());
    }
  }
  if (n === 6) acc = 0; // fell far behind (e.g. the process was paused): don't spiral
  if (now - windowStart >= 5000) {
    stats.measuredHz = (ticksInWindow * 1000) / (now - windowStart);
    ticksInWindow = 0;
    windowStart = now;
  }
  if (now - lastSave >= SAVE_EVERY_MS) {
    lastSave = now;
    saveWindow();
  }
  if (now - lastDeck >= 1000) {
    lastDeck = now;
    for (const room of rooms.values()) if (room.connected().length) room.broadcast(JSON.stringify(deckFor(room)));
    gc();
    if (rooms.size === 0 && loop) {
      clearInterval(loop);
      loop = null;
    }
  }
}
