#!/usr/bin/env node
// Two scripted crew members fly one sleigh through a real server.
//   node scripts/bots.mjs [baseUrl]      (default http://localhost:8911)
// The reins bot creates a room and flies; the brake bot joins a few seconds
// into the flight (so the autopilot handover is exercised) and brakes.
// Checks: both bots see byte-identical snapshots, the handover event arrives,
// both get the same receipt id, the receipt can be fetched over HTTP, and
// (because bots never make the board) the flight stays off tonight's board.

import { autopilotBrake, simpleReins } from "../netlify/server/sim.ts";

const base = (process.argv[2] ?? "http://localhost:8911").replace(/\/$/, "");
const wsBase = base.replace(/^http/, "ws");
const TIMEOUT_MS = 120_000;

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}

function bot(label, params) {
  const url = `${wsBase}/api/ws?${new URLSearchParams(params)}`;
  const ws = new WebSocket(url);
  const b = {
    label, ws, world: null, code: null, seat: null,
    snaps: new Map(), events: [], receipt: null, lastSent: null, lastSentAt: 0,
    pings: [], onSnap: null,
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === "welcome") {
      b.world = msg.world;
      b.code = msg.code;
      b.seat = msg.seat;
    } else if (msg.type === "s") {
      b.snaps.set(msg.k, e.data);
      b.events.push(...msg.ev);
      b.onSnap?.(msg);
    } else if (msg.type === "receipt") {
      b.receipt = msg.receipt;
    } else if (msg.type === "pong") {
      b.pings.push(performance.now() - msg.id);
    } else if (msg.type === "gone" || msg.type === "error") {
      fail(`${label} got ${msg.type}: ${JSON.stringify(msg)}`);
    }
  };
  ws.onerror = () => fail(`${label} socket error (${url})`);
  b.open = new Promise((res) => ws.addEventListener("open", res, { once: true }));
  b.send = (obj) => ws.readyState === 1 && ws.send(JSON.stringify(obj));
  return b;
}

// Rebuild just enough sim state from a snapshot for the scripted controllers.
function stateFrom(snap, world) {
  return {
    phase: snap.ph, x: snap.x, y: snap.y, vx: snap.vx, vy: snap.vy, dir: snap.d,
    deliveries: world.deliveries.map((h, i) => ({ house: h, outcome: snap.dl[i] })),
  };
}

function throttledInput(b, key, value) {
  const now = performance.now();
  if (value === b.lastSent || now - b.lastSentAt < 50) return; // only on change, max 20/s
  b.lastSent = value;
  b.lastSentAt = now;
  b.send({ type: "in", [key]: value });
}

const timer = setTimeout(() => fail("timed out before the flight ended"), TIMEOUT_MS);
const t0 = performance.now();

const reins = bot("reins", { create: "1", cid: `bot-reins-${Date.now()}`, name: "Reins bot" });
await reins.open;
while (!reins.code) await new Promise((r) => setTimeout(r, 20));
console.log(`room ${reins.code} created on ${base}, seat ${reins.seat}`);
if (reins.seat !== "reins") fail(`creator should hold the reins, got ${reins.seat}`);

reins.onSnap = (s) => {
  if (s.ph === "flying") throttledInput(reins, "r", simpleReins(stateFrom(s, reins.world), reins.world));
};

// Ping a few times.
for (let i = 0; i < 5; i++) {
  reins.send({ type: "ping", id: performance.now() });
  await new Promise((r) => setTimeout(r, 100));
}

// Let the autopilot hold the brake for a while, then join on the brake mid-flight.
while (true) {
  const last = [...reins.snaps.values()].at(-1);
  if (last && JSON.parse(last).t >= 3) break;
  await new Promise((r) => setTimeout(r, 50));
}
const brake = bot("brake", { room: reins.code, seat: "brake", cid: `bot-brake-${Date.now()}`, name: "Brake bot" });
await brake.open;
while (!brake.seat) await new Promise((r) => setTimeout(r, 20));
console.log(`brake bot joined mid-flight, seat ${brake.seat}`);
if (brake.seat !== "brake") fail(`second device should get the brake, got ${brake.seat}`);
brake.onSnap = (s) => {
  if (s.ph === "flying") throttledInput(brake, "b", autopilotBrake(stateFrom(s, brake.world), brake.world));
};

while (!reins.receipt || !brake.receipt) await new Promise((r) => setTimeout(r, 50));
clearTimeout(timer);

// Compare the snapshots both bots received for the same ticks.
let common = 0;
let diff = 0;
for (const [k, text] of brake.snaps) {
  if (!reins.snaps.has(k)) continue;
  common++;
  if (reins.snaps.get(k) !== text) diff++;
}
const taken = reins.events.find((e) => e.e === "brake-taken");
const landings = reins.events.filter((e) => e.e === "land");
const r = reins.receipt;

console.log(`snapshots: reins ${reins.snaps.size}, brake ${brake.snaps.size}, same tick ${common}, differing ${diff}`);
console.log(`handover: ${taken ? `brake taken by ${taken.name}` : "missing"}`);
console.log(`landings: ${landings.map((l) => l.q).join(", ") || "none"}`);
console.log(`receipt ${r.id}: ${r.clean} clean, ${r.time} s, score ${r.score}, stamp ${r.grade?.stamp} ("${r.grade?.note}")`);
console.log(`  headline: ${r.headline}`);
for (const d of r.deliveries) console.log(`  ${d.house}: ${d.line} (${d.touch}${d.chimney ? ", down the chimney" : ""}, ${d.pts} pts)`);
for (const line of r.crewLines ?? []) console.log(`  crew: ${line}`);
console.log(`  ${r.teamwork.line}`);
if (reins.pings.length) console.log(`ping: median ${reins.pings.sort((a, b) => a - b)[reins.pings.length >> 1].toFixed(1)} ms`);

if (common < 50) fail(`too few shared snapshots (${common})`);
if (diff > 0) fail(`${diff} snapshots differed between the two devices`);
if (!taken) fail("no 'brake taken' event after the brake bot joined");
if (brake.receipt.id !== r.id) fail(`receipt ids differ: ${r.id} vs ${brake.receipt.id}`);
if (r.deliveries.length !== 3) fail("receipt should list 3 deliveries");
if (!(r.teamwork.human > 0 && r.teamwork.autopilot > 0)) fail("teamwork should show both human and autopilot brake time");
if (typeof r.score !== "number" || !r.grade?.stamp || !r.headline) fail("receipt is missing score, grade or headline");
if (!Array.isArray(r.crewLines) || r.crewLines.length < 3) fail(`expected crew lines for reins, brake and autopilot, got ${JSON.stringify(r.crewLines)}`);
const lastSnap = JSON.parse([...reins.snaps.values()].at(-1));
if (typeof lastSnap.sc !== "number" || !Array.isArray(lastSnap.tg) || !Array.isArray(lastSnap.ch)) fail("snapshot is missing sc/tg/ch");

const res = await fetch(`${base}/api/receipt/${r.id}`);
if (!res.ok) fail(`GET /api/receipt/${r.id} returned ${res.status}`);
const fetched = (await res.json()).receipt;
if (fetched.id !== r.id) fail("fetched receipt does not match");
// The board is written in the background after the flight, so give it a moment,
// then check the bots' flight was kept off it.
await new Promise((res) => setTimeout(res, 1000));
const board = await (await fetch(`${base}/api/board`)).json();
if (!Array.isArray(board.board) || !Array.isArray(board.pairs) || !Array.isArray(board.solo)) fail(`unexpected /api/board shape: ${JSON.stringify(board).slice(0, 120)}`);
const listed = [...board.board, ...board.pairs, ...board.solo];
if (listed.some((b) => b.id === r.id || b.crew.some((n) => /bot/i.test(n)))) fail("a bot flight made it onto the board");
console.log(`board: ${board.board.length} flight(s), ${board.pairs.length} pair, ${board.solo.length} solo; bots kept off it`);

reins.ws.close();
brake.ws.close();
console.log(`PASS in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exit(0);
