import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  FLIGHT_LIMIT, LAND, POINTS,
  autopilotBrake, initialState, makeWorld, scoreLanding, simpleReins, step, targetHouse, touchFor,
  type SimEvent, type SimState, type World,
} from "../netlify/server/sim.ts";
import { boardView, buildReceipt, gradeFor, rankBoard, type HumanStats } from "../netlify/server/receipts.ts";

type Land = Extract<SimEvent, { e: "land" }>;

function flying(seed: number) {
  const w = makeWorld(seed);
  const s = initialState(w);
  while (s.phase === "countdown") step(s, w, { r: 0, b: 0 });
  return { w, s };
}

/** Mark the first `n` deliveries as done so stop n+1 is the target. */
function skipTo(s: SimState, n: number) {
  for (let k = 0; k < n; k++) {
    s.deliveries[k].outcome = "clean";
    s.deliveries[k].touch = "firm";
  }
}

/** Put the sleigh just above the target patch at x, moving at (vx, vy), and step once. */
function touchDown(seed: number, stop: number, where: "middle" | "zone", vx: number, vy: number, b = 1) {
  const { w, s } = flying(seed);
  skipTo(s, stop);
  const p = targetHouse(s, w)!.patch!;
  s.x = where === "zone" ? p.zone + 6 : (p.x0 + p.zone) / 2;
  s.y = p.y + 0.5;
  s.vx = vx;
  s.vy = vy;
  const ev = step(s, w, { r: 0, b });
  return { w, s, land: ev.find((e) => e.e === "land") as Land | undefined };
}

test("world: weather never changes the houses", () => {
  // Hashes of makeWorld(seed).houses from before wind existed (patch.zone is new).
  const before: Record<number, string> = { 42: "f04804e91128763e", 7: "6afdf50a0bb5d295", 123456: "e093ee4a00db8a7b" };
  for (const [seed, hash] of Object.entries(before)) {
    const houses = makeWorld(Number(seed)).houses.map((h) => (h.patch ? { ...h, patch: { x0: h.patch.x0, x1: h.patch.x1, y: h.patch.y } } : h));
    assert.equal(createHash("sha256").update(JSON.stringify(houses)).digest("hex").slice(0, 16), hash, `seed ${seed}`);
  }
  const w = makeWorld(42);
  assert.deepEqual(w.updrafts.map((u) => u.house), w.deliveries.slice(1));
  assert.equal(w.gusts.length, 1);
  for (const i of w.deliveries) {
    const p = w.houses[i].patch!;
    assert.ok(p.zone > p.x0 && p.x1 - p.zone >= 46 && p.x1 - p.zone <= 56, "chimney zone is the chimney end of the patch");
  }
});

test("touch grades: feather, firm and thud", () => {
  assert.equal(touchFor(20, -20), "feather");
  assert.equal(touchFor(LAND.featherVx - 1, -(LAND.featherVy - 1)), "feather");
  assert.equal(touchFor(70, -30), "firm");
  assert.equal(touchFor(30, -60), "firm");
  assert.equal(touchFor(LAND.softVx + 5, -20), "thud");
  assert.equal(touchFor(30, -(LAND.softVy + 5)), "thud");

  const soft = touchDown(7, 0, "middle", 30, -20).land!;
  assert.equal(soft.touch, "feather");
  assert.equal(soft.q, "clean");
  assert.equal(soft.chimney, false);
  assert.equal(soft.pts, POINTS.feather);
  const hard = touchDown(7, 0, "middle", 40, -(LAND.softVy + 30)).land!;
  assert.equal(hard.touch, "thud");
  assert.equal(hard.q, "bumpy");
  assert.equal(hard.pts, POINTS.thud);
  assert.ok(hard.impact > LAND.softVy, "impact is the touchdown sink rate");
});

test("chimney zone: landing at the chimney end adds the bonus and a perfect starts a streak", () => {
  const { s, land } = touchDown(7, 0, "zone", 30, -20);
  assert.ok(land, "landed in the zone");
  assert.equal(land!.chimney, true);
  assert.equal(land!.streak, 1);
  assert.equal(land!.pts, POINTS.feather + POINTS.chimney + POINTS.streak);
  assert.equal(s.score, land!.pts);
  assert.equal(s.deliveries[0].chimney, true);
  assert.equal(s.deliveries[0].touch, "feather");
  assert.match(land!.line, /^Wool jumper|^[A-Z]/);

  const firm = touchDown(7, 0, "zone", 75, -30).land!;
  assert.equal(firm.chimney, true);
  assert.equal(firm.streak, 0, "a firm landing is not perfect");
  assert.equal(firm.pts, POINTS.firm + POINTS.chimney);
});

test("streak: consecutive perfects pay 100, 200, 300 more; anything else resets it", () => {
  const { s } = flying(1);
  assert.equal(scoreLanding(s, "feather", true), 550);
  assert.equal(scoreLanding(s, "feather", true), 650);
  assert.equal(s.streak, 2);
  assert.equal(scoreLanding(s, "firm", true), 350);
  assert.equal(s.streak, 0);
  assert.equal(s.bestStreak, 2);
  assert.equal(scoreLanding(s, "feather", true), 550);
  assert.equal(s.score, 550 + 650 + 350 + 550);
});

test("bumps cost 20 points each, never below zero", () => {
  const { w, s } = flying(5);
  s.score = 30;
  s.x = 100;
  s.y = 25;
  s.vy = -200;
  step(s, w, { r: -1, b: 1 });
  assert.equal(s.score, 10);
  s.y = 25;
  s.vy = -200;
  for (let i = 0; i < 40 && s.y > 23; i++) step(s, w, { r: -1, b: 1 });
  s.y = 25;
  s.vy = -200;
  step(s, w, { r: -1, b: 1 });
  assert.equal(s.score, 0);

  const b = flying(3);
  const h = b.w.houses.find((x) => !x.delivery)!;
  b.s.score = 100;
  b.s.x = (h.x0 + h.x1) / 2;
  b.s.y = Math.max(...h.roof.map((p) => p[1])) - 5;
  b.s.vy = -60;
  b.s.vx = 150;
  assert.ok(step(b.s, b.w, { r: 0, b: 0 }).some((e) => e.e === "bounce"));
  assert.equal(b.s.score, 80);
});

test("time bonus: every second left is worth 4 points when all gifts are in", () => {
  const { w, s } = touchDown(9, 2, "middle", 60, -45);
  assert.equal(s.phase, "unloading");
  const before = s.score;
  while ((s.phase as string) !== "ended") step(s, w, { r: 0, b: 0 });
  assert.equal(s.endReason, "done");
  assert.equal(s.score - before, Math.round((FLIGHT_LIMIT - s.t) * POINTS.timePerSecond));
});

function columnTest(w: World, s: SimState, x: number, y: number) {
  const c = structuredClone(s);
  c.x = x;
  c.y = y;
  c.vx = 50;
  c.vy = 0;
  const ev = step(c, w, { r: 0, b: 0 });
  return { vy: c.vy, ev };
}

test("updraft: chimney smoke lifts the sleigh inside its column, only while that stop is pending", () => {
  const { w, s } = flying(42);
  skipTo(s, 1);
  const u = w.updrafts[0];
  const ch = w.houses[u.house].chimney!;
  const y = ch.top + 20;
  const inside = columnTest(w, s, (u.x0 + u.x1) / 2, y);
  const outside = columnTest(w, s, u.x0 - 100, y);
  assert.ok(inside.vy - outside.vy > 1, `lift inside ${inside.vy} vs outside ${outside.vy}`);
  assert.ok(inside.ev.some((e) => e.e === "updraft" && e.on));
  const above = columnTest(w, s, (u.x0 + u.x1) / 2, u.top + 10);
  assert.ok(Math.abs(above.vy - outside.vy) < 0.01, "no lift above the top of the column");

  skipTo(s, 2); // stop 2 delivered: its smoke no longer matters
  const done = columnTest(w, s, (u.x0 + u.x1) / 2, y);
  assert.ok(Math.abs(done.vy - outside.vy) < 0.01);
});

test("gust: a tailwind band speeds the sleigh up on the approach to the last stop", () => {
  const { w, s } = flying(42);
  skipTo(s, 2);
  const g = w.gusts[0];
  const run = (x: number) => {
    const c = structuredClone(s);
    c.x = x;
    c.y = (g.y0 + g.y1) / 2;
    c.vx = 150;
    c.vy = 0;
    c.dir = 1;
    const evs: SimEvent[] = [];
    for (let i = 0; i < 6; i++) evs.push(...step(c, w, { r: 0.1, b: 0 }));
    return { vx: c.vx, evs };
  };
  const inGust = run(g.x0 + 20);
  const calm = run(g.x0 - 300);
  assert.ok(inGust.vx > calm.vx + 3, `gust ${inGust.vx} vs calm ${calm.vx}`);
  assert.ok(inGust.evs.some((e) => e.e === "gust" && e.on));
});

test("autopilot lands firm, not feather: a great run needs a human on the brake", () => {
  let feather = 0;
  let chimney = 0;
  let firm = 0;
  for (let seed = 200; seed < 240; seed++) {
    const w = makeWorld(seed);
    const s = initialState(w);
    while (s.phase !== "ended") step(s, w, { r: simpleReins(s, w), b: autopilotBrake(s, w) });
    for (const d of s.deliveries) {
      if (d.touch === "feather") feather++;
      if (d.touch === "firm") firm++;
      if (d.chimney) chimney++;
    }
  }
  assert.ok(firm >= 110, `firm ${firm} of 120`);
  assert.ok(feather <= 6 && chimney <= 6, `feather ${feather}, chimney ${chimney}`);
});

// ---------- receipts and board ----------

const stat = (o: Partial<HumanStats> & Pick<HumanStats, "name" | "seat">): HumanStats => ({
  presses: 0, heldTicks: 0, late: 0, climbs: 0, dives: 0, bumps: 0, lastB: 0, lastR: 0, ...o,
});

function receiptFor(touches: ("feather" | "firm" | "thud" | null)[], opts: { score: number; streak?: number; auto?: number; human?: number; rattles?: number[] }) {
  const w = makeWorld(42);
  const s = initialState(w);
  s.deliveries.forEach((d, k) => {
    const t = touches[k];
    d.outcome = t === null ? "missed" : t === "thud" ? "bumpy" : "clean";
    d.touch = t;
    d.rattles = opts.rattles?.[k] ?? 0;
    d.line = `${d.gift}: ${t ?? "missed"} line ${k}`;
  });
  return buildReceipt({
    id: "abcdefgh", ts: 0, flight: 1, time: 40, reason: touches.includes(null) ? "time" : "done",
    crew: [{ name: "Pip", seat: "reins" }, { name: "Juniper", seat: "brake" }, ...(opts.auto ? [{ name: "Autopilot", seat: "brake" as const }] : [])],
    deliveries: s.deliveries, world: w, bounces: 1,
    humanBrake: opts.human ?? 40, autoBrake: opts.auto ?? 0,
    score: opts.score, bestStreak: opts.streak ?? 0, tickHz: 30,
    stats: [stat({ name: "Pip", seat: "reins", climbs: 9, dives: 7, bumps: 1 }), stat({ name: "Juniper", seat: "brake", presses: 14, heldTicks: 300, late: 2 })],
  });
}

test("receipt: grade, headline, crew lines and pair", () => {
  const great = receiptFor(["feather", "feather", "feather"], { score: 2100, streak: 3 });
  assert.equal(great.grade.stamp, "FIRST CLASS");
  assert.equal(great.pair, true);
  assert.equal(great.score, 2100);
  assert.equal(great.bestStreak, 3);
  assert.match(great.headline, /feather line/, "clean runs still get a headline");
  assert.deepEqual(great.deliveries.map((d) => d.touch), ["feather", "feather", "feather"]);
  assert.equal(great.crewLines[0], "Pip climbed 9 times and dived 7. One roof got a visit.");
  assert.equal(great.crewLines[1], "Juniper braked 14 times for 10 s. 2 a touch late.");

  const plain = receiptFor(["firm", "firm", "firm"], { score: 770, auto: 30, human: 5 });
  assert.equal(plain.grade.stamp, "SECOND CLASS");
  assert.equal(plain.pair, false, "mostly autopilot on the brake is not a pair flight");
  assert.equal(plain.crewLines.at(-1), "Autopilot braked for 30 s and asked for nothing.");

  const rattled = receiptFor(["firm", "feather", "firm"], { score: 900, rattles: [0, 0, 2] });
  assert.match(rattled.headline, /line 2/, "a rattled gift beats a feather landing");
  assert.equal(rattled.grade.stamp, "SIGNED FOR");

  const messy = receiptFor(["firm", "thud", null], { score: 400 });
  assert.equal(messy.grade.stamp, "HANDLE WITH CARE");
  assert.match(messy.headline, /missed/, "a missed gift is the headline");
  assert.equal(receiptFor([null, null, null], { score: 0 }).grade.stamp, "RETURN TO SENDER");
  assert.equal(gradeFor({ score: 500, bestStreak: 0, deliveries: [{ outcome: "bumpy", touch: "thud" }] }).stamp, "HANDLE WITH CARE");
});

test("board: ranks by score, then time; bots never appear; pairs and solo split", () => {
  const e = (id: string, crew: string[], score: number, time: number, pair: boolean) => ({ id, crew, clean: 3, time, ts: 0, score, pair });
  const ranked = rankBoard([
    e("a", ["Pip", "Juniper"], 900, 40, true),
    e("b", ["Pip", "Autopilot"], 1200, 50, false),
    e("c", ["Reins bot", "Brake bot"], 5000, 20, true),
    e("d", ["Holly", "Wick"], 1200, 45, true),
  ]);
  assert.deepEqual(ranked.map((x) => x.id), ["d", "b", "a"]);
  const view = boardView([...ranked, e("z", ["ROBOTNIK"], 9999, 1, true)]);
  assert.deepEqual(view.pairs.map((x) => x.id), ["d", "a"]);
  assert.deepEqual(view.solo.map((x) => x.id), ["b"]);
  assert.ok(view.board.every((x) => !/bot/i.test(x.crew.join())));
  // Entries saved before scoring existed still rank.
  const old = rankBoard([{ id: "o", crew: ["Pip", "Juniper"], clean: 3, time: 30, ts: 0 }]);
  assert.equal(old[0].score, 600);
  assert.equal(old[0].pair, true);
});
