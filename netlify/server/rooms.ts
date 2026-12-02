// Rooms live in this process's memory. One server instance owns every sleigh,
// steps them all from one 30 Hz loop, and broadcasts snapshots at 15 Hz.

import type { WebSocket } from "@netlify/server";
import * as sim from "./sim.ts";
import { addToBoard, buildReceipt, newReceiptId, saveReceipt, type CrewEntry, type Receipt } from "./receipts.ts";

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

export const ELF_NAMES = [
  "Pip", "Juniper", "Tinsel", "Bramble", "Clementine", "Fennel", "Holly", "Marzipan",
  "Nutmeg", "Quill", "Sprocket", "Thimble", "Wick", "Ember", "Pudding", "Clove",
];

export const stats = {
  flights: 0,
  measuredHz: sim.TICK_HZ,
  startedAt: Date.now(),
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
  receipt: Receipt | null = null;
  emptySince = 0;
  createdAt = Date.now();

  constructor(code: string) {
    this.code = code;
    this.newFlight();
  }

  newFlight() {
    this.flight++;
    this.seed = newSeed();
    this.world = sim.makeWorld(this.seed);
    this.state = sim.initialState(this.world);
    this.humanBrakeTicks = 0;
    this.autoBrakeTicks = 0;
    this.crewLog.clear();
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

  step() {
    this.tick++;
    const s = this.state;
    if (this.paused) return;
    const reins = this.holder("reins");
    const brake = this.holder("brake");
    const r = reins ? reins.r : 0;
    const b = brake ? brake.b : sim.autopilotBrake(s, this.world);
    if (s.phase === "flying" || s.phase === "unloading") {
      if (brake) this.humanBrakeTicks++;
      else this.autoBrakeTicks++;
      if (reins) this.crewLog.set(`${reins.name}|reins`, { name: reins.name, seat: "reins" });
      if (brake) this.crewLog.set(`${brake.name}|brake`, { name: brake.name, seat: "brake" });
    }
    const ev = sim.step(s, this.world, { r, b });
    for (const e of ev) {
      this.events.push(e);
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
    });
    this.receipt = receipt;
    this.broadcast(JSON.stringify({ type: "receipt", receipt }));
    // Persist in the background; the flight never waits for storage.
    void saveReceipt(receipt).then(() => addToBoard(receipt)).catch(() => {});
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
      ev: this.events,
    };
    this.events = [];
    return JSON.stringify(snap);
  }

  broadcast(text: string) {
    for (const m of this.members.values()) send(m.socket, text);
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
    if (r.emptySince && now - r.emptySince > ttl) rooms.delete(code);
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
  };
}

// ---------- the one loop ----------

let loop: ReturnType<typeof setInterval> | null = null;
let last = 0;
let acc = 0;
let ticksInWindow = 0;
let windowStart = 0;
let lastDeck = 0;

function ensureLoop() {
  if (loop) return;
  last = performance.now();
  windowStart = last;
  acc = 0;
  loop = setInterval(runLoop, 5);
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
