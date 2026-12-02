import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Room, resetRooms, restoreRoom, setRoomStore, stats, validSaved, SAVE_MAX_AGE, SAVE_ENDED_MAX_AGE, type SavedRoom } from "../netlify/server/rooms.ts";
import { simpleReins, autopilotBrake } from "../netlify/server/sim.ts";

after(() => {
  resetRooms();
  setRoomStore(null);
});

/** A socket that swallows everything the room sends. */
function fakeSocket() {
  const sock = { readyState: 1, sent: [] as string[], send(m: string) { sock.sent.push(m); }, close() { sock.readyState = 3; } };
  return sock as unknown as import("@netlify/server").WebSocket & { sent: string[] };
}

function crew(room: Room) {
  room.join(fakeSocket(), "cid-reins", "Pip", "reins");
  room.join(fakeSocket(), "cid-brake", "Juniper", "brake");
}

/** Scripted inputs: the reins fly like the calm bot, the brake follows the autopilot with a wobble. */
function drive(room: Room, ticks: number) {
  const reins = room.members.get("cid-reins")!;
  const brake = room.members.get("cid-brake")!;
  for (let i = 0; i < ticks; i++) {
    reins.r = simpleReins(room.state, room.world);
    brake.b = Math.max(0, Math.min(1, autopilotBrake(room.state, room.world) + ((room.tick % 17) < 3 ? 0.3 : 0)));
    room.step();
  }
}

test("snapshot restore: a room saved mid-flight carries on exactly as if nothing happened", () => {
  const a = new Room("TEST", 4242);
  crew(a);
  drive(a, 30 * 20); // countdown plus ~17 s of flight, past the first stop
  assert.ok(a.state.deliveries.some((d) => d.outcome !== null), "a gift is already in");
  const saved = JSON.parse(JSON.stringify(a.toSaved())) as SavedRoom;
  assert.ok(validSaved(saved, "TEST"));

  const b = Room.fromSaved(saved);
  assert.equal(b.tick, a.tick);
  assert.equal(b.paused, true, "restored room waits until its crew reconnects");
  crew(b);
  assert.equal(b.members.get("cid-reins")!.seat, "reins", "seats come back with the members");
  assert.equal(b.members.get("cid-brake")!.seat, "brake");

  drive(a, 30 * 50);
  drive(b, 30 * 50);
  assert.deepEqual(b.state, a.state);
  assert.equal(b.state.score, a.state.score);
  assert.equal(a.state.phase, "ended");
  assert.ok(a.receipt && b.receipt);
  assert.equal(b.receipt!.score, a.receipt!.score);
  assert.deepEqual(b.receipt!.crewLines, a.receipt!.crewLines, "per-player stats survive the restore");
});

test("restoreRoom: loads from the store, registers the room and says so", async () => {
  const mem = new Map<string, unknown>();
  setRoomStore({
    async get(k) { return mem.get(k) ?? null; },
    async set(k, v) { mem.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { mem.delete(k); },
  });
  const a = new Room("KMNP", 99);
  crew(a);
  drive(a, 200);
  await a.save();
  assert.ok(mem.has("KMNP"));
  const before = stats.restored;

  const [r1, r2] = await Promise.all([restoreRoom("kmnp"), restoreRoom("KMNP")]);
  assert.ok(r1);
  assert.equal(r1, r2, "two devices reconnecting at once get the same room");
  assert.equal(r1!.tick, a.tick);
  assert.deepEqual(r1!.state, a.state);
  assert.equal(stats.restored, before + 1);
  assert.ok(r1!.events.some((e) => (e as { e: string }).e === "restored"));
  const sock = fakeSocket();
  r1!.join(sock, "cid-reins", "Pip", null);
  const welcome = JSON.parse(sock.sent[0]);
  assert.equal(welcome.type, "welcome");
  assert.equal(welcome.restored, true);
  assert.equal(welcome.seat, "reins");

  assert.equal(await restoreRoom("ZZZZ"), null, "nothing saved under that code");
  resetRooms();
});

test("restoreRoom rejects stale, ended and malformed saves", async () => {
  const mem = new Map<string, unknown>();
  setRoomStore({ async get(k) { return mem.get(k) ?? null; }, async set() {}, async delete() {} });
  const a = new Room("WXYA", 5);
  crew(a);
  drive(a, 120);
  const now = Date.now();

  mem.set("WXYA", { ...a.toSaved(), savedAt: now - SAVE_MAX_AGE - 1000 });
  assert.equal(await restoreRoom("WXYA"), null, "older than 15 minutes");

  const ended = a.toSaved(now - SAVE_ENDED_MAX_AGE - 1000);
  ended.state.phase = "ended";
  mem.set("WXYA", ended);
  assert.equal(await restoreRoom("WXYA"), null, "a finished flight from minutes ago");

  for (const bad of [{ v: 1 }, "nonsense", null, { ...a.toSaved(), code: "QQQQ" }, { ...a.toSaved(), state: { phase: "flying" } }]) {
    mem.set("WXYA", bad);
    assert.equal(await restoreRoom("WXYA"), null, JSON.stringify(bad)?.slice(0, 40));
  }
  setRoomStore({ async get() { throw new Error("Blobs down"); }, async set() {}, async delete() {} });
  assert.equal(await restoreRoom("WXYA"), null, "storage errors mean no restore, not a crash");
  resetRooms();
});
