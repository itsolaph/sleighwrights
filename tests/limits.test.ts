import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  ABUSE_BURST, ACTION_BURST, IpLimiter, MAX_FRAME, MISS_BURST, MISS_PER_SEC, SOCKET_BURST, SOCKET_PER_SEC,
  SocketLimiter, TokenBucket, clientIp,
} from "../netlify/server/limits.ts";
import { MAX_WRITES_PER_WINDOW, Room, planSaves, resetRooms, saveAll, setRoomStore, type SavedRoom } from "../netlify/server/rooms.ts";
import { boardView, dedupeCrews, rankBoard, type BoardEntry } from "../netlify/server/receipts.ts";

after(() => {
  resetRooms();
  setRoomStore(null);
});

function fakeSocket() {
  const sock = { readyState: 1, sent: [] as string[], send(m: string) { sock.sent.push(m); }, close() { sock.readyState = 3; } };
  return sock as unknown as import("@netlify/server").WebSocket & { sent: string[] };
}

// ---------- token bucket ----------

test("token bucket: full burst, then deny, then refill at its rate", () => {
  const b = new TokenBucket(5, 2, 0);
  for (let i = 0; i < 5; i++) assert.equal(b.take(0), true, `burst token ${i}`);
  assert.equal(b.take(0), false, "empty after the burst");
  assert.equal(b.take(400), false, "0.8 of a token is not a token");
  assert.equal(b.take(500), true, "one token after half a second at 2/s");
  assert.equal(b.take(500), false);
  assert.equal(b.peek(10_000), true, "peek doesn't take");
  assert.equal(b.tokens, 5, "never refills past the burst");
  assert.equal(b.idle(10_000), true);
});

// ---------- per socket ----------

test("socket limiter: a real client never gets dropped", () => {
  const l = new SocketLimiter(0);
  // 20 inputs a second plus a ping every 2 s, for a whole minute
  for (let ms = 0; ms < 60_000; ms += 50) {
    assert.equal(l.frame(24, ms), "ok", `input at ${ms} ms`);
    if (ms % 2000 === 0) assert.equal(l.frame(30, ms), "ok", `ping at ${ms} ms`);
  }
  assert.equal(l.dropped, 0);
  // a couple of seat swaps and a "fly again" in quick succession are fine
  for (let i = 0; i < ACTION_BURST; i++) assert.equal(l.kind(i ? "seat" : "again", 60_000), "ok");
  assert.equal(l.kind("in", 60_000), "ok", "inputs cost nothing extra");
});

test("socket limiter: a flood is dropped, then the socket is closed", () => {
  const l = new SocketLimiter(0);
  const verdicts: string[] = [];
  for (let i = 0; i < SOCKET_BURST + ABUSE_BURST + 5; i++) verdicts.push(l.frame(10, 0));
  assert.deepEqual(verdicts.slice(0, SOCKET_BURST), Array(SOCKET_BURST).fill("ok"), "the burst gets through");
  assert.equal(verdicts[SOCKET_BURST], "drop", "then messages are dropped");
  assert.equal(verdicts.at(-1), "close", "and sustained abuse closes the socket");
  // a slower flood (twice the allowed rate) also ends in a close, just later
  const slow = new SocketLimiter(0);
  let closedAt = -1;
  for (let ms = 0; ms < 60_000 && closedAt < 0; ms += 1000 / (SOCKET_PER_SEC * 2 + 20)) {
    if (slow.frame(10, ms) === "close") closedAt = ms;
  }
  assert.ok(closedAt > 0 && closedAt < 30_000, `closed after ${Math.round(closedAt)} ms`);
});

test("socket limiter: oversized frames close at once, seat spam is dropped", () => {
  const l = new SocketLimiter(0);
  assert.equal(l.frame(MAX_FRAME, 0), "ok");
  assert.equal(l.frame(MAX_FRAME + 1, 0), "close");
  const s = new SocketLimiter(0);
  const seats = Array.from({ length: ACTION_BURST + 3 }, () => s.kind("seat", 0));
  assert.deepEqual(seats.slice(0, ACTION_BURST), Array(ACTION_BURST).fill("ok"));
  assert.equal(seats[ACTION_BURST], "drop");
  assert.equal(s.kind("seat", 2500), "ok", "one more after a couple of seconds");
});

// ---------- per IP ----------

test("ip limiter: each address has its own bucket; idle ones are forgotten", () => {
  const miss = new IpLimiter(MISS_BURST, MISS_PER_SEC, 10_000, 0);
  for (let i = 0; i < MISS_BURST; i++) assert.equal(miss.take("203.0.113.9", 0), true);
  assert.equal(miss.take("203.0.113.9", 0), false, "the guesser is out");
  assert.equal(miss.peek("203.0.113.9", 0), false);
  assert.equal(miss.take("198.51.100.4", 0), true, "a different address is unaffected");
  assert.equal(miss.peek("192.0.2.1", 0), true, "an unknown address may try");
  assert.equal(miss.take("203.0.113.9", 1000 / MISS_PER_SEC), true, "one more guess after the refill time");
  // after everything refills, pruning empties the map
  miss.prune(10 * 60 * 60 * 1000, true);
  assert.equal(miss.size, 0);
  // a flood of fresh addresses never grows the map past its cap
  const small = new IpLimiter(1, 0.001, 50, 0);
  for (let i = 0; i < 500; i++) small.take(`10.0.${i >> 8}.${i & 255}`, 1);
  assert.ok(small.size <= 50, `size ${small.size}`);
});

test("guessing room codes: ten misses, then one every thirty seconds", () => {
  // what it would take one address to hit one of 10 live rooms among 18^4 codes
  const codes = 18 ** 4;
  const perHour = MISS_PER_SEC * 3600;
  const hoursToHit = codes / 10 / perHour;
  assert.equal(codes, 104_976);
  assert.ok(hoursToHit > 50, `about ${Math.round(hoursToHit)} hours per address`);
});

test("clientIp: Netlify's header, then x-forwarded-for, then local", () => {
  const req = (h: Record<string, string>) => new Request("http://x/api/room/ABCD", { headers: h });
  assert.equal(clientIp(req({ "x-nf-client-connection-ip": "203.0.113.9", "x-forwarded-for": "1.1.1.1" })), "203.0.113.9");
  assert.equal(clientIp(req({ "x-forwarded-for": "198.51.100.4, 10.0.0.1" })), "198.51.100.4");
  assert.equal(clientIp(req({})), "local");
});

// ---------- room snapshots ----------

function countingStore() {
  const writes: string[] = [];
  setRoomStore({
    async get() { return null; },
    async set(k: string, _v: SavedRoom) { writes.push(k); },
    async delete() {},
  });
  return writes;
}

function flyingRoom(code: string, seed: number) {
  const room = new Room(code, seed);
  room.join(fakeSocket(), `${code}-reins`, "Pip", "reins");
  for (let i = 0; i < 120; i++) room.step(); // past the countdown, flying
  return room;
}

test("no snapshot write when the room hasn't changed", async () => {
  const writes = countingStore();
  const room = flyingRoom("KMNP", 7);
  assert.equal(room.needsSave(), true, "a new room has never been written");
  await room.save();
  assert.equal(writes.length, 1);
  assert.equal(room.needsSave(), false, "nothing changed since the write");
  assert.equal(planSaves([room], 8, 0).picks.length, 0);
  room.step();
  assert.equal(room.needsSave(), true, "one tick of flight is a change");
  await room.save();

  // a paused room (reins gone) keeps ticking its counter but its state is frozen
  const spectator = fakeSocket();
  room.join(spectator, "watcher", "Holly", "spectator");
  room.leave([...room.members.values()].find((m) => m.seat === "reins")!.socket!);
  assert.equal(room.paused, true);
  await room.save();
  const before = writes.length;
  for (let i = 0; i < 90; i++) room.step();
  assert.equal(room.needsSave(), false, "three seconds paused is not a change");
  await saveAll(200);
  assert.equal(writes.length, before, "shutdown skips unchanged rooms too");
});

test("no snapshot write without anyone connected", async () => {
  const writes = countingStore();
  const room = flyingRoom("WXYA", 8);
  room.leave([...room.members.values()][0].socket!);
  assert.equal(room.connected().length, 0);
  assert.equal(room.needsSave(), false, "changed, but nobody is there to come back to it");
  assert.equal(planSaves([room], 8, 0).picks.length, 0);
  assert.equal(writes.length, 0);
});

test("at most N writes per save window, shared out round robin", () => {
  countingStore();
  const list = Array.from({ length: 20 }, (_, i) => flyingRoom(`R${String.fromCharCode(65 + i)}AA`, i + 1));
  const first = planSaves(list, MAX_WRITES_PER_WINDOW, 0);
  assert.equal(first.picks.length, MAX_WRITES_PER_WINDOW);
  assert.deepEqual(first.picks, list.slice(0, MAX_WRITES_PER_WINDOW));
  const second = planSaves(list, MAX_WRITES_PER_WINDOW, first.cursor);
  assert.deepEqual(second.picks, list.slice(MAX_WRITES_PER_WINDOW, 2 * MAX_WRITES_PER_WINDOW), "the next window starts where the last stopped");
  const third = planSaves(list, MAX_WRITES_PER_WINDOW, second.cursor);
  assert.deepEqual(third.picks.slice(0, 4), list.slice(16, 20), "and wraps round");
  assert.deepEqual(third.picks.slice(4), list.slice(0, 4));
});

// ---------- board ----------

test("board: one line per crew, their best run, whichever seat each had", () => {
  const e = (id: string, crew: string[], score: number, pair = true): BoardEntry =>
    ({ id, crew, clean: 3, time: 40, ts: 0, score, pair }) as BoardEntry;
  const view = boardView([
    e("a", ["Pip", "Juniper"], 700),
    e("b", ["Juniper", "Pip"], 900), // same crew, seats swapped, better run
    e("c", ["pip", "juniper "], 650), // same crew, typed differently
    e("d", ["Holly", "Wick"], 800),
    e("e", ["Holly", "Autopilot"], 500, false),
    e("f", ["Holly", "Autopilot"], 600, false),
  ]);
  assert.deepEqual(view.pairs.map((x) => x.id), ["b", "d"]);
  assert.deepEqual(view.solo.map((x) => x.id), ["f"]);
  assert.deepEqual(dedupeCrews(rankBoard([e("x", ["A", "B"], 1), e("y", ["B", "A"], 2)])).map((x) => x.id), ["y"]);
});
