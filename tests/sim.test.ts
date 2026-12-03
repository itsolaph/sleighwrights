import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DT, FLIGHT_LIMIT, GIFTS, LAND, TICK_HZ, UNLOAD_TIME,
  autopilotBrake, initialState, makeWorld, simpleReins, step, targetHouse,
  type SimEvent, type SimState, type World,
} from "../netlify/server/sim.ts";
import { rankBoard, teamworkLine } from "../netlify/server/receipts.ts";

function flyTo(s: SimState, w: World) {
  // Skip the countdown.
  while (s.phase === "countdown") step(s, w, { r: 0, b: 0 });
}

/** Put the sleigh just above the first target's patch with a given velocity. */
function hover(seed: number, vx: number, vy: number) {
  const w = makeWorld(seed);
  const s = initialState(w);
  flyTo(s, w);
  const h = targetHouse(s, w)!;
  const p = h.patch!;
  s.x = (p.x0 + p.x1) / 2;
  s.y = p.y + 0.5;
  s.vx = vx;
  s.vy = vy;
  return { w, s, h };
}

test("world: 14 houses, 3 delivery houses with landing patches and gifts", () => {
  const w = makeWorld(42);
  assert.equal(w.houses.length, 14);
  assert.equal(w.deliveries.length, 3);
  for (const i of w.deliveries) {
    const h = w.houses[i];
    assert.ok(h.delivery && h.patch && h.chimney && h.gift);
    assert.ok(h.patch!.x1 - h.patch!.x0 >= 150, "landing patch is generous");
    assert.ok(h.chimney!.x0 > h.patch!.x1, "chimney sits beside the patch, not on it");
  }
  // Ordered left to right without overlap.
  for (let i = 1; i < w.houses.length; i++) assert.ok(w.houses[i].x0 > w.houses[i - 1].x1);
});

test("landing: slow touchdown on a delivery patch is clean", () => {
  const { w, s, h } = hover(7, 40, -30);
  // Ease off reins so gravity wins, brake held so speed stays low.
  const ev = step(s, w, { r: -1, b: 1 });
  const land = ev.find((e) => e.e === "land") as Extract<SimEvent, { e: "land" }>;
  assert.ok(land, "landed");
  assert.equal(land.h, h.i);
  assert.equal(land.q, "clean");
  assert.equal(s.phase, "unloading");
  assert.match(land.line, /^[A-Z][^:]+: .+/);
});

test("landing: thresholds separate clean from bumpy", () => {
  for (const [vx, vy, want] of [
    [LAND.softVx - 10, -(LAND.softVy - 10), "clean"],
    [LAND.softVx + 40, -20, "bumpy"],
    [40, -(LAND.softVy + 40), "bumpy"],
  ] as const) {
    const { w, s } = hover(11, vx, vy);
    const ev = step(s, w, { r: 0, b: 0 });
    const land = ev.find((e) => e.e === "land") as Extract<SimEvent, { e: "land" }> | undefined;
    assert.ok(land, `landed at vx=${vx} vy=${vy}`);
    assert.equal(land!.q, want, `vx=${vx} vy=${vy}`);
  }
});

test("bounce: a non-delivery roof pops the sleigh back up and rattles a gift", () => {
  const w = makeWorld(3);
  const s = initialState(w);
  flyTo(s, w);
  const h = w.houses.find((x) => !x.delivery)!;
  s.x = (h.x0 + h.x1) / 2;
  s.y = Math.max(...h.roof.map((p) => p[1])) - 5;
  s.vy = -60;
  s.vx = 150;
  const ev = step(s, w, { r: 0, b: 0 });
  assert.ok(ev.some((e) => e.e === "bounce"));
  assert.ok(s.vy > 0, "moving up after the bounce");
  assert.equal(s.rattles, 1);
  assert.equal(s.phase, "flying");
});

test("ground: touching the snow lifts the sleigh, nobody crashes", () => {
  const w = makeWorld(5);
  const s = initialState(w);
  flyTo(s, w);
  s.x = 100;
  s.y = 25;
  s.vy = -200;
  const ev = step(s, w, { r: -1, b: 1 });
  assert.ok(ev.some((e) => e.e === "ground"));
  assert.ok(s.vy > 0);
  assert.equal(s.phase, "flying");
});

test("unloading pauses 1.2 s, then the sleigh takes off for the next stop", () => {
  const { w, s } = hover(9, 30, -20);
  step(s, w, { r: 0, b: 1 });
  assert.equal(s.phase, "unloading");
  let ticks = 0;
  let took = false;
  while (!took && ticks < 100) {
    took = step(s, w, { r: 0, b: 0 }).some((e) => e.e === "takeoff");
    ticks++;
  }
  assert.ok(took);
  assert.ok(Math.abs(ticks * DT - UNLOAD_TIME) <= DT * 1.5, `unloaded in ${ticks * DT}s`);
});

test("autopilot brake + a calm scripted reins player finishes a flight inside 60 s", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const w = makeWorld(seed);
    const s = initialState(w);
    while (s.phase !== "ended") step(s, w, { r: simpleReins(s, w), b: autopilotBrake(s, w) });
    assert.equal(s.endReason, "done", `seed ${seed} ran out of time`);
    assert.ok(s.t < 60, `seed ${seed} took ${s.t.toFixed(1)} s`);
    assert.ok(s.t < FLIGHT_LIMIT);
    assert.ok(s.deliveries.every((d) => d.outcome === "clean" || d.outcome === "bumpy"), `seed ${seed}`);
  }
});

test("a sloppy keyboard player with reaction delay still delivers everything", () => {
  for (let seed = 100; seed < 115; seed++) {
    const w = makeWorld(seed);
    const s = initialState(w);
    const q: number[] = [];
    let r = 0;
    while (s.phase !== "ended") {
      const ideal = simpleReins(s, w);
      q.push(ideal > 0.35 ? 1 : ideal < -0.35 ? -1 : 0);
      const key = q.length > 8 ? q[q.length - 9] : 0;
      r += Math.max(-5 / TICK_HZ, Math.min(5 / TICK_HZ, key - r));
      step(s, w, { r, b: autopilotBrake(s, w) });
    }
    assert.equal(s.endReason, "done", `seed ${seed}`);
  }
});

test("time limit: with nobody flying, the flight ends at 75 s and gifts are marked missed", () => {
  const w = makeWorld(21);
  const s = initialState(w);
  let ticks = 0;
  while (s.phase !== "ended" && ticks < 10_000) {
    step(s, w, { r: 1, b: 0 }); // hold the sleigh up at the ceiling forever
    ticks++;
  }
  assert.equal(s.endReason, "time");
  assert.ok(Math.abs(s.t - FLIGHT_LIMIT) < DT * 1.5);
  assert.ok(s.deliveries.every((d) => d.outcome === "missed" && d.line));
});

test("determinism: same seed and inputs give identical flights", () => {
  const run = (seed: number) => {
    const w = makeWorld(seed);
    const s = initialState(w);
    const log: string[] = [];
    let i = 0;
    while (s.phase !== "ended") {
      const r = Math.sin(i++ * 0.05) * 0.8; // wobbly but scripted
      const ev = step(s, w, { r, b: autopilotBrake(s, w) });
      if (ev.length) log.push(`${i}:${JSON.stringify(ev)}`);
    }
    return { w: JSON.stringify(w), s: JSON.stringify(s), log: log.join("|") };
  };
  assert.deepEqual(run(1234), run(1234));
  assert.notEqual(makeWorld(1).houses.map((h) => h.name).join(), makeWorld(2).houses.map((h) => h.name).join());
});

test("condition lines: about forty, each gift has five outcomes", () => {
  const lines = GIFTS.flatMap((g) => [g.clean, g.rattled, g.bumpy, g.feather]);
  assert.ok(lines.length >= 30);
  assert.equal(new Set(lines).size, lines.length, "no duplicate lines");
});

test("board ranks clean landings first, then faster time; keeps 10", () => {
  const e = (id: string, clean: number, time: number) => ({ id, crew: ["Pip"], clean, time, ts: 0 });
  const ranked = rankBoard([e("a", 2, 30), e("b", 3, 50), e("c", 3, 40), ...Array.from({ length: 12 }, (_, i) => e(`z${i}`, 0, 70))]);
  assert.deepEqual(ranked.slice(0, 3).map((x) => x.id), ["c", "b", "a"]);
  assert.equal(ranked.length, 10);
  assert.match(teamworkLine(10, 5), /human for 10 s and autopilot for 5 s/);
});

test("world: the three stops never share a house number (phone tags show only the number)", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const w = makeWorld(seed);
    const nos = w.deliveries.map((i) => /^No\. (\d+) /.exec(w.houses[i].name)![1]);
    assert.equal(new Set(nos).size, 3, `seed ${seed}: ${nos.join(", ")}`);
  }
});
