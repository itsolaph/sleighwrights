// Pure sleigh simulation. No I/O, no clocks, no Math.random: everything that
// varies comes from the seed, so the same seed and inputs give the same flight.

export const TICK_HZ = 30;
export const DT = 1 / TICK_HZ;
export const FLIGHT_LIMIT = 75; // seconds
export const UNLOAD_TIME = 1.2; // seconds the elves need on a roof
export const COUNTDOWN = 3; // seconds before the reindeer set off

export const PHYS = {
  gravity: 260,
  baseLift: 238, // reindeer magic: almost cancels gravity when nobody brakes
  brakeLiftLoss: 0.72, // braking slows the reindeer, so the sleigh drops
  reinLift: 230,
  vDamp: 1.6,
  cruise: 175,
  brakeSpeed: 36,
  accel: 1.5,
  brakeAccel: 2.2,
  maxVx: 220,
  maxVy: 230,
  ceiling: 640,
  ground: 22,
  halfLength: 26,
};

export const LAND = { softVy: 90, softVx: 100 };

export type Outcome = "clean" | "bumpy" | "missed";
export type Phase = "countdown" | "flying" | "unloading" | "ended";

export interface Patch { x0: number; x1: number; y: number }
export interface Chimney { x0: number; x1: number; top: number }
export interface House {
  i: number;
  name: string; // "No. 7 Larch Row"
  x0: number;
  x1: number;
  wall: number; // eaves height
  roof: [number, number][]; // polyline from (x0, wall) to (x1, wall)
  chimney: Chimney | null;
  delivery: boolean;
  patch: Patch | null;
  gift: string | null;
}
export interface World { seed: number; width: number; houses: House[]; deliveries: number[] }

export interface Delivery {
  house: number;
  outcome: Outcome | null;
  line: string | null;
  gift: string;
  rattles: number;
  at: number | null; // flight time
}

export interface SimState {
  phase: Phase;
  t: number; // flight time in seconds
  cd: number; // countdown left
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  r: number; // reins actually applied this tick
  b: number; // brake actually applied this tick
  unload: number;
  graceHouse: number;
  grace: number;
  rattles: number; // rattles since last delivery
  bounces: number;
  rng: number;
  deliveries: Delivery[];
  endReason: "done" | "time" | null;
}

export type SimEvent =
  | { e: "go" }
  | { e: "land"; h: number; q: "clean" | "bumpy"; line: string; gift: string }
  | { e: "bounce"; h: number; what: "roof" | "chimney" }
  | { e: "ground" }
  | { e: "turn"; dir: 1 | -1 }
  | { e: "takeoff"; h: number }
  | { e: "end"; reason: "done" | "time" };

// ---------- seeded randomness ----------

export function nextRandom(seed: number): [number, number] {
  // mulberry32
  let a = (seed + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, a];
}

export function makeRng(seed: number) {
  let s = seed >>> 0;
  return {
    next() {
      const [v, ns] = nextRandom(s);
      s = ns;
      return v;
    },
    range(a: number, b: number) {
      return a + (b - a) * this.next();
    },
    int(a: number, b: number) {
      return Math.floor(this.range(a, b + 1));
    },
    pick<T>(arr: readonly T[]): T {
      return arr[Math.floor(this.next() * arr.length)];
    },
  };
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

// ---------- town ----------

export const STREETS = [
  "Larch Row", "Tallow Lane", "Mitten Street", "Kettle Yard", "Brambling Close",
  "Lantern Hill", "Coldharbour Walk", "Spruce Terrace", "Thimble Lane", "Wren Crescent",
  "Candlewick Road", "Sledgate",
];

// Gift, then condition lines for: clean, clean but rattled, bumpy, missed.
export const GIFTS: { gift: string; clean: string; rattled: string; bumpy: string; missed: string }[] = [
  { gift: "Snow globe", clean: "intact", rattled: "snowing indoors, slightly", bumpy: "now a weather event", missed: "still on the sleigh, still snowing" },
  { gift: "Accordion", clean: "in tune, regrettably", rattled: "one suspiciously musical box", bumpy: "has opinions now", missed: "wheezing gently in the back" },
  { gift: "Tea set", clean: "all six cups accounted for", rattled: "five cups and a saucer of mystery", bumpy: "now a puzzle", missed: "kept for the elves' break" },
  { gift: "Model train", clean: "on the rails", rattled: "running a few minutes late", bumpy: "derailed into a sculpture", missed: "cancelled, replacement bus service" },
  { gift: "Jigsaw, 1,000 pieces", clean: "1,000 pieces, sealed", rattled: "1,000 pieces, freshly shuffled", bumpy: "somewhere between 990 and 1,010 pieces", missed: "unopened, unsolved" },
  { gift: "Wool jumper", clean: "folded like a shop display", rattled: "folded like a teenager did it", bumpy: "unharmed. It's a jumper", missed: "worn by the reindeer, briefly" },
  { gift: "Box of baubles", clean: "twelve of twelve", rattled: "eleven, plus glitter", bumpy: "now a box of glitter", missed: "hung on the sleigh instead" },
  { gift: "Drum kit", clean: "silent until morning, as agreed", rattled: "already heard by the neighbours", bumpy: "played itself one short solo", missed: "the neighbours send their thanks" },
  { gift: "Gingerbread house", clean: "structurally sound", rattled: "awaiting planning permission", bumpy: "now a gingerbread bungalow", missed: "partly eaten in transit" },
  { gift: "Telescope", clean: "lens spotless", rattled: "slightly better at looking sideways", bumpy: "now a kaleidoscope", missed: "used to look for the house" },
  { gift: "Board game", clean: "rules intact, friendships pending", rattled: "dice now loaded", bumpy: "the board survived, the rules did not", missed: "nobody wanted to be the banker" },
  { gift: "Houseplant", clean: "thriving", rattled: "leaning, philosophically", bumpy: "repotted, mostly into the box", missed: "enjoying the fresh air" },
];

export function giftIndex(name: string) {
  return GIFTS.findIndex((g) => g.gift === name);
}

export function makeWorld(seed: number): World {
  const rng = makeRng(seed ^ 0x5eed);
  const houses: House[] = [];
  // Three delivery houses, one in each third of the street.
  const deliveries = [rng.int(1, 4), rng.int(5, 8), rng.int(10, 13)];
  let x = 420;
  let streetIdx = rng.int(0, STREETS.length - 1);
  let streetLeft = rng.int(3, 5);
  let no = rng.int(1, 9);
  const giftPool = GIFTS.map((g) => g.gift);
  for (let i = 0; i < 14; i++) {
    const delivery = deliveries.includes(i);
    const w = delivery ? rng.range(270, 320) : rng.range(170, 280);
    const wall = delivery ? rng.range(130, 200) : rng.range(110, 230);
    const x0 = x;
    const x1 = x + w;
    let roof: [number, number][];
    let chimney: Chimney | null = null;
    let patch: Patch | null = null;
    const kind = delivery
      ? rng.pick(["flat", "mansard"] as const)
      : rng.pick(["gable", "steep", "shed", "stepped", "mansard", "flat", "gable"] as const);
    if (kind === "flat") {
      const top = wall + rng.range(10, 18);
      roof = [[x0, wall], [x0, top], [x1, top], [x1, wall]];
    } else if (kind === "mansard") {
      const top = wall + rng.range(26, 44);
      const inset = delivery ? 22 : rng.range(24, 40);
      roof = [[x0, wall], [x0 + inset, top], [x1 - inset, top], [x1, wall]];
    } else if (kind === "gable" || kind === "steep") {
      const peak = wall + (kind === "steep" ? rng.range(90, 130) : rng.range(45, 75));
      const cx = x0 + w * rng.range(0.42, 0.58);
      roof = [[x0, wall], [cx, peak], [x1, wall]];
    } else if (kind === "shed") {
      const hi = wall + rng.range(40, 70);
      roof = rng.next() < 0.5 ? [[x0, wall], [x0, hi], [x1, wall + 8]] : [[x0, wall], [x0, wall + 8], [x1, hi], [x1, wall]];
    } else {
      // stepped gable
      const steps = 3;
      const sw = w / (2 * steps + 1);
      const dh = rng.range(24, 32);
      const left: [number, number][] = [[x0, wall]];
      for (let s = 0; s < steps; s++) {
        const y = wall + (s + 1) * dh;
        left.push([x0 + s * sw, y], [x0 + (s + 1) * sw, y]);
      }
      const right = left.map(([a, b]) => [x0 + x1 - a, b] as [number, number]).reverse();
      roof = [...left, ...right];
    }
    if (delivery) {
      const top = roof[1][1];
      const left = roof[1][0];
      const right = roof[roof.length - 2][0];
      // Chimney on the far right of the roof; the rest is the landing patch.
      const cw = 26;
      chimney = { x0: right - cw - 8, x1: right - 8, top: top + 46 };
      patch = { x0: left + 6, x1: chimney.x0 - 14, y: top };
    } else if (kind !== "stepped" && rng.next() < 0.55) {
      const cw = rng.range(18, 26);
      const cxx = rng.range(x0 + w * 0.2, x1 - w * 0.2 - cw);
      const base = Math.max(roofHeightAt(roof, cxx), roofHeightAt(roof, cxx + cw));
      chimney = { x0: cxx, x1: cxx + cw, top: base + rng.range(22, 40) };
    }
    if (--streetLeft < 0) {
      streetIdx = (streetIdx + 1 + rng.int(0, 2)) % STREETS.length;
      streetLeft = rng.int(3, 5);
      no = rng.int(1, 9);
    } else {
      no += rng.int(1, 2);
    }
    let gift: string | null = null;
    if (delivery) {
      const gi = rng.int(0, giftPool.length - 1);
      gift = giftPool.splice(gi, 1)[0];
    }
    houses.push({
      i, name: `No. ${no} ${STREETS[streetIdx]}`,
      x0: round1(x0), x1: round1(x1), wall: round1(wall),
      roof: roof.map(([a, b]) => [round1(a), round1(b)] as [number, number]),
      chimney: chimney && { x0: round1(chimney.x0), x1: round1(chimney.x1), top: round1(chimney.top) },
      delivery, patch: patch && { x0: round1(patch.x0), x1: round1(patch.x1), y: round1(patch.y) }, gift,
    });
    x = x1 + rng.range(50, 130);
  }
  return { seed, width: Math.round(x + 400), houses, deliveries };
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function roofHeightAt(roof: [number, number][], x: number): number {
  let best = -Infinity;
  for (let k = 0; k < roof.length - 1; k++) {
    const [ax, ay] = roof[k];
    const [bx, by] = roof[k + 1];
    if (ax === bx) {
      if (Math.abs(x - ax) < 0.01) best = Math.max(best, ay, by);
      continue;
    }
    const lo = Math.min(ax, bx);
    const hi = Math.max(ax, bx);
    if (x >= lo && x <= hi) best = Math.max(best, ay + ((by - ay) * (x - ax)) / (bx - ax));
  }
  return best;
}

/** Highest solid point of a house (roof or chimney) under the span [a, b]. */
export function topUnder(h: House, a: number, b: number): { y: number; chimney: boolean } {
  let y = -Infinity;
  let chimney = false;
  if (b < h.x0 || a > h.x1) return { y, chimney };
  const lo = Math.max(a, h.x0);
  const hi = Math.min(b, h.x1);
  for (let k = 0; k <= 4; k++) y = Math.max(y, roofHeightAt(h.roof, lo + ((hi - lo) * k) / 4));
  for (const [px] of h.roof) if (px >= lo && px <= hi) y = Math.max(y, roofHeightAt(h.roof, px));
  const c = h.chimney;
  if (c && b >= c.x0 && a <= c.x1 && c.top > y) {
    y = c.top;
    chimney = true;
  }
  return { y, chimney };
}

// ---------- state ----------

export function initialState(world: World): SimState {
  return {
    phase: "countdown", t: 0, cd: COUNTDOWN,
    x: 80, y: 400, vx: 0, vy: 0, dir: 1, r: 0, b: 0,
    unload: 0, graceHouse: -1, grace: 0, rattles: 0, bounces: 0,
    rng: (world.seed * 2654435761) >>> 0,
    deliveries: world.deliveries.map((i) => ({
      house: i, outcome: null, line: null, gift: world.houses[i].gift ?? "Parcel", rattles: 0, at: null,
    })),
    endReason: null,
  };
}

export function targetHouse(s: SimState, world: World): House | null {
  const d = s.deliveries.find((d) => d.outcome === null);
  return d ? world.houses[d.house] : null;
}

function rand(s: SimState) {
  const [v, ns] = nextRandom(s.rng);
  s.rng = ns;
  return v;
}

export function conditionLine(gift: string, outcome: Outcome, rattles: number): string {
  const g = GIFTS[giftIndex(gift)] ?? GIFTS[0];
  const line = outcome === "missed" ? g.missed : outcome === "bumpy" ? g.bumpy : rattles > 0 ? g.rattled : g.clean;
  return `${g.gift}: ${line}`;
}

/** Advance one tick. Mutates `s`, returns what happened. */
export function step(s: SimState, world: World, input: { r: number; b: number }): SimEvent[] {
  const ev: SimEvent[] = [];
  const r = clamp(Number.isFinite(input.r) ? input.r : 0, -1, 1);
  const b = clamp(Number.isFinite(input.b) ? input.b : 0, 0, 1);

  if (s.phase === "ended") return ev;

  if (s.phase === "countdown") {
    s.r = r;
    s.b = b;
    s.cd -= DT;
    // bob gently while the reindeer paw the air
    s.y = 400 + Math.sin(s.cd * 3) * 4;
    if (s.cd <= 0) {
      s.cd = 0;
      s.phase = "flying";
      s.vx = 90;
      ev.push({ e: "go" });
    }
    return ev;
  }

  s.t += DT;

  if (s.phase === "unloading") {
    s.r = 0;
    s.b = 0;
    s.unload -= DT;
    if (s.unload <= 0) {
      const next = targetHouse(s, world);
      if (!next) return finish(s, "done", ev);
      const h = world.houses[s.graceHouse];
      s.phase = "flying";
      s.grace = 0.8;
      s.vy = 150;
      s.dir = next.x0 > (h.x0 + h.x1) / 2 ? 1 : -1;
      s.vx = s.dir * 70;
      ev.push({ e: "takeoff", h: h.i });
    }
    if (s.t >= FLIGHT_LIMIT) return finish(s, "time", ev);
    return ev;
  }

  // flying
  s.r = r;
  s.b = b;
  const target = targetHouse(s, world);
  if (target && target.patch) {
    const p = target.patch;
    if (s.dir > 0 && s.x > p.x1 + 140) {
      s.dir = -1;
      ev.push({ e: "turn", dir: -1 });
    } else if (s.dir < 0 && s.x < p.x0 - 140) {
      s.dir = 1;
      ev.push({ e: "turn", dir: 1 });
    }
  }

  const want = s.dir * (PHYS.brakeSpeed + (PHYS.cruise - PHYS.brakeSpeed) * (1 - b) * (1 - b));
  const k = PHYS.accel + PHYS.brakeAccel * b;
  s.vx += (want - s.vx) * Math.min(1, k * DT);
  const ay = -PHYS.gravity + PHYS.baseLift * (1 - PHYS.brakeLiftLoss * b) + PHYS.reinLift * r - PHYS.vDamp * s.vy;
  s.vy += ay * DT;
  s.vx = clamp(s.vx, -PHYS.maxVx, PHYS.maxVx);
  s.vy = clamp(s.vy, -PHYS.maxVy, PHYS.maxVy);
  s.x += s.vx * DT;
  s.y += s.vy * DT;
  if (s.grace > 0) s.grace -= DT;

  if (s.y > PHYS.ceiling) {
    s.y = PHYS.ceiling;
    if (s.vy > 0) s.vy = 0;
  }
  s.x = clamp(s.x, 20, world.width - 20);

  if (s.y <= PHYS.ground) {
    s.y = PHYS.ground;
    s.vy = 150;
    s.vx *= 0.6;
    s.rattles++;
    s.bounces++;
    ev.push({ e: "ground" });
  } else {
    const a = s.x - PHYS.halfLength;
    const bb = s.x + PHYS.halfLength;
    for (const h of world.houses) {
      if (bb < h.x0 || a > h.x1) continue;
      if (s.grace > 0 && h.i === s.graceHouse) continue;
      const top = topUnder(h, a, bb);
      if (s.y > top.y) continue;
      const d = s.deliveries.find((d) => d.house === h.i && d.outcome === null);
      const p = h.patch;
      if (d && p && !top.chimney && s.x >= p.x0 && s.x <= p.x1) {
        const soft = Math.abs(s.vy) < LAND.softVy && Math.abs(s.vx) < LAND.softVx;
        const q = soft ? "clean" : "bumpy";
        d.outcome = q;
        d.rattles = s.rattles;
        d.line = conditionLine(d.gift, q, s.rattles);
        d.at = s.t;
        s.rattles = 0;
        s.phase = "unloading";
        s.unload = UNLOAD_TIME;
        s.graceHouse = h.i;
        s.y = p.y;
        s.vx = 0;
        s.vy = 0;
        ev.push({ e: "land", h: h.i, q, line: d.line, gift: d.gift });
        break;
      }
      // Bounce: pop up, lose speed, rattle the cargo.
      s.y = top.y + 2;
      s.vy = Math.max(160, Math.abs(s.vy) * 0.5);
      s.vx *= 0.5;
      s.rattles++;
      s.bounces++;
      s.graceHouse = h.i;
      s.grace = 0.25;
      ev.push({ e: "bounce", h: h.i, what: top.chimney ? "chimney" : "roof" });
      // deterministic little wobble so repeated bounces don't look identical
      s.vy += rand(s) * 20;
      break;
    }
  }

  if (s.t >= FLIGHT_LIMIT) return finish(s, "time", ev);
  return ev;
}

function finish(s: SimState, reason: "done" | "time", ev: SimEvent[]): SimEvent[] {
  s.phase = "ended";
  s.endReason = reason;
  s.vx = 0;
  s.vy = 0;
  for (const d of s.deliveries) {
    if (d.outcome === null) {
      d.outcome = "missed";
      d.line = conditionLine(d.gift, "missed", 0);
    }
  }
  ev.push({ e: "end", reason });
  return ev;
}

// ---------- helpers that fly the sleigh (autopilot brake, scripted reins) ----------

/** What the autopilot does with the brake: ease off far away, slow and drop near a target. */
export function autopilotBrake(s: SimState, world: World): number {
  if (s.phase !== "flying") return 0;
  const tgt = targetHouse(s, world);
  if (!tgt || !tgt.patch) return 0;
  const p = tgt.patch;
  const cx = (p.x0 + p.x1) / 2;
  const ahead = (cx - s.x) * s.dir;
  const alt = s.y - p.y;
  if (ahead < -60) return 0.15;
  if (ahead > 650) return 0;
  const wantSpeed = clamp(50 + ahead * 0.22, 50, 175);
  let b = clamp((Math.abs(s.vx) - wantSpeed) / 70, 0, 1);
  const over = s.x >= p.x0 - 30 && s.x <= p.x1;
  if (ahead < 200 && alt > 20) b = Math.max(b, clamp(0.3 + (alt - 20) / 220, 0, over ? 0.7 : 0.5));
  if (alt < 70 && s.vy < -LAND.softVy * 0.7) b = Math.min(b, 0.1);
  return round2(b);
}

/** Highest obstacle under [a, b], optionally ignoring one house's roof. */
function obstacleTop(world: World, a: number, b: number, skip: number): number {
  let y: number = PHYS.ground;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (const h of world.houses) {
    if (hi < h.x0 || lo > h.x1) continue;
    if (h.i === skip) {
      const c = h.chimney;
      if (c && hi >= c.x0 && lo <= c.x1) y = Math.max(y, c.top);
      continue;
    }
    y = Math.max(y, topUnder(h, lo, hi).y);
  }
  return y;
}

/** A calm, scripted reins player: clear the roofs, then settle onto the target patch. */
export function simpleReins(s: SimState, world: World): number {
  if (s.phase !== "flying") return 0;
  const tgt = targetHouse(s, world);
  let look = s.x + s.dir * (90 + Math.abs(s.vx) * 1.3);
  let wantY: number;
  let skip = -1;
  if (tgt && tgt.patch) {
    const p = tgt.patch;
    const cx = (p.x0 + p.x1) / 2;
    const ahead = (cx - s.x) * s.dir;
    skip = tgt.i;
    // Don't look past the patch centre: the chimney beyond it isn't in the way.
    if (ahead > 0 && ahead < Math.abs(look - s.x)) look = cx;
    if (ahead < 260 && ahead > -80) wantY = p.y + (ahead > 90 ? 30 : -20);
    else wantY = 330;
  } else wantY = 330;
  const clear = obstacleTop(world, s.x - s.dir * PHYS.halfLength, look, skip) + 46;
  wantY = Math.max(wantY, clear);
  const err = wantY - s.y;
  let r = clamp(err / 90 - s.vy / 150, -1, 1);
  if (tgt && tgt.patch && s.y - tgt.patch.y < 60 && s.vy < -55) r = Math.max(r, 0.5);
  return Math.round(r * 10) / 10;
}
