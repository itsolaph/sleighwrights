// The printed receipt (public/js/receipt.js) against real simulated flights:
// every line it prints has to add up to the total the server scored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FLIGHT_LIMIT, POINTS, autopilotBrake, initialState, makeWorld, simpleReins, step } from "../netlify/server/sim.ts";
import { buildReceipt } from "../netlify/server/receipts.ts";
import { receiptLines, scoreLines } from "../public/js/receipt.js";

/** Fly one flight; `wobble` makes the reins sloppy so some flights bump and thud. */
function fly(seed, wobble, brakes = true) {
  const w = makeWorld(seed);
  const s = initialState(w);
  let k = 0;
  while (s.phase !== "ended" && k++ < 30 * 90) {
    const r = simpleReins(s, w) + (wobble ? Math.sin(k * 0.21 + seed) * wobble : 0);
    step(s, w, { r: Math.max(-1, Math.min(1, r)), b: brakes ? autopilotBrake(s, w) : 0 });
  }
  return buildReceipt({
    id: `t${seed}`, ts: 0, flight: 1, time: s.t, reason: s.endReason ?? "time",
    crew: [{ name: "Pip", seat: "reins" }, { name: "Juniper", seat: "brake" }],
    deliveries: s.deliveries, world: w, bounces: s.bounces,
    humanBrake: 30, autoBrake: 0, score: s.score, bestStreak: s.bestStreak, stats: [], tickHz: 30,
  });
}

test("receipt lines add up to the total, flight after flight", () => {
  let thuds = 0;
  for (let seed = 1; seed <= 24; seed++) {
    for (const [wobble, brakes] of [[0, true], [0.6, true], [1.2, true], [2.5, false]]) {
      const r = fly(seed, wobble, brakes);
      const sc = scoreLines(r);
      const rows = sc.rows.reduce((t, x) => t + x.base + x.chimney + x.streak, 0);
      assert.equal(rows, sc.sum);
      assert.equal(rows, r.deliveries.reduce((t, d) => t + d.pts, 0), `seed ${seed}: landing lines match the server's points`);
      assert.equal(sc.sum - sc.penalty + sc.bonus, r.score, `seed ${seed} wobble ${wobble}: lines add up`);
      if (r.reason === "done") assert.ok(Math.abs(sc.bonus - (FLIGHT_LIMIT - r.time) * POINTS.timePerSecond) <= 3, "the time bonus is 4 a second left");
      else assert.equal(sc.bonus, 0, "no time bonus when the clock ran out");
      assert.ok(sc.penalty <= r.bounces * POINTS.bump, "never charged more than 20 a bump");
      thuds += r.deliveries.filter((d) => d.touch === "thud").length;
      // the printed text: TOTAL shows the score, and the funny line is printed once
      const lines = receiptLines(r);
      const total = lines.find((l) => l.cls.includes("total"));
      assert.equal(total.right, r.score.toLocaleString("en-GB"));
      const said = lines.filter((l) => l.text === r.headline);
      assert.equal(said.length, 1, "the headline is not repeated");
      assert.equal(said[0].cls, "big");
    }
  }
  assert.ok(thuds > 0, "some flights thudded");
});

test("receipt: bumps cost 20 each, and a score stuck at zero still adds up", () => {
  const r = fly(3, 0);
  assert.equal(r.reason, "done");
  // the same flight with two bumps on the way: 40 off the total
  const bumpy = { ...r, bounces: 2, score: r.score - 2 * POINTS.bump };
  const sc = scoreLines(bumpy);
  assert.equal(sc.penalty, 40);
  assert.equal(sc.bonus, scoreLines(r).bonus, "the time bonus does not move");
  assert.equal(sc.sum - sc.penalty + sc.bonus, bumpy.score);
  const lines = receiptLines(bumpy);
  assert.ok(lines.some((l) => l.left === "Bumps, 2 x -20" && l.right === "-40"));
  // bumped while the score was still 0: the floor ate part of the penalty
  const early = { ...r, bounces: 3, score: r.score - POINTS.bump };
  const se = scoreLines(early);
  assert.equal(se.sum - se.penalty + se.bonus, early.score);
  assert.ok(Math.abs(se.bonus - (FLIGHT_LIMIT - r.time) * POINTS.timePerSecond) <= 3);
});
