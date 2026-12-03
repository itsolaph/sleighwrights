// Sleighwrights server: one long-running Netlify Server process owns every
// sleigh. It holds the rooms in memory, simulates them at 30 Hz and talks to
// every device over WebSockets. Blobs keeps the receipts, tonight's board, and
// a snapshot of every live room so a flight survives an instance swap.

import { getWebSockets, onShutdown, upgradeWebSocket } from "@netlify/server";
import { allSockets, cleanName, createRoom, deckFor, getRoom, restoreRoom, roomCount, saveAll, stats, INSTANCE, type Room, type Seat } from "./rooms.ts";
import { getBoardView, loadReceipt } from "./receipts.ts";
import { MAX_FRAME, SocketLimiter, clientIp, limits } from "./limits.ts";
import { TICK_HZ, makeWorld } from "./sim.ts";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const SEATS: Seat[] = ["reins", "brake", "spectator"];
const CODE = /^[A-Z]{4}$/;
const slowDown = () => json({ error: "Too many tries from here. Wait a minute and try again." }, 429);

/** May this address look up a room code? Hits are cheap; misses are what guessing costs. */
function mayLookUp(ip: string): boolean {
  return limits.lookup.take(ip) && limits.miss.peek(ip);
}

export default async (req: Request) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (path === "/api/ws") {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "Expected a WebSocket upgrade" }, 426);
    // Refuse before the upgrade, so a flood never gets a socket at all.
    const ip = clientIp(req);
    const ok = url.searchParams.get("create") === "1" ? limits.create.take(ip) : mayLookUp(ip);
    if (!ok) return slowDown();
    return connect(req, url, ip);
  }
  if (path === "/api/health") {
    return json({ ok: true, uptime: Math.floor(process.uptime()), rooms: roomCount(), sockets: allSockets(), flights: stats.flights, tickHz: TICK_HZ, inst: INSTANCE, restored: stats.restored });
  }
  if (path === "/api/town") {
    // Tonight's town for the start screen: same street for everyone, changes daily.
    const day = Math.floor(Date.now() / 86_400_000);
    return json({ world: makeWorld(day * 7919 + 17) });
  }
  if (path === "/api/board") {
    return json(await getBoardView());
  }
  if (path.startsWith("/api/receipt/")) {
    const r = await loadReceipt(path.slice("/api/receipt/".length));
    return r ? json({ receipt: r }) : json({ error: "No receipt with that id" }, 404);
  }
  if (path.startsWith("/api/room/")) {
    const ip = clientIp(req);
    if (!mayLookUp(ip)) return slowDown();
    const code = path.slice("/api/room/".length).toUpperCase();
    const room = CODE.test(code) ? getRoom(code) ?? (await restoreRoom(code)) : null;
    if (!room) {
      limits.miss.take(ip);
      return json({ error: "No flight with that code" }, 404);
    }
    return json({ code: room.code, crew: room.connected().length });
  }
  return json({ error: "Not found" }, 404);
};

function connect(req: Request, url: URL, ip: string): Response {
  const { socket, response } = upgradeWebSocket(req, { idleTimeout: 30 });
  const cid = (url.searchParams.get("cid") ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40) || crypto.randomUUID();
  const name = cleanName(url.searchParams.get("name"));
  const seatParam = url.searchParams.get("seat") as Seat | null;
  const want = seatParam && SEATS.includes(seatParam) ? seatParam : null;
  const code = (url.searchParams.get("room") ?? "").toUpperCase();

  // `room` is only set once this socket has joined, so messages that arrive
  // while a room is being restored from Blobs are ignored harmlessly.
  let room: Room | undefined | null;
  socket.onopen = async () => {
    let target: Room | null | undefined;
    if (url.searchParams.get("create") === "1") {
      target = createRoom();
      if (!target) {
        socket.send(JSON.stringify({ type: "error", message: "The sky is full right now. Try again in a minute." }));
        socket.close(4003, "full");
        return;
      }
    } else {
      target = CODE.test(code) ? getRoom(code) ?? (await restoreRoom(code)) : undefined;
      if (!target) limits.miss.take(ip);
      if (socket.readyState !== 1) return; // gave up while we looked
      if (!target) {
        socket.send(JSON.stringify({ type: "gone", code }));
        socket.close(4004, "no such room");
        return;
      }
    }
    const member = target.join(socket, cid, name, want);
    if (!member) {
      socket.send(JSON.stringify({ type: "error", message: "This flight already has ten devices on it." }));
      socket.close(4003, "full");
      return;
    }
    room = target;
  };

  // Every frame is charged before it is even parsed, whatever it says. The
  // transport (upgradeWebSocket) has no payload cap of its own, so the first
  // oversized frame closes the socket.
  const limiter = new SocketLimiter();
  const shut = (code: number, why: string) => {
    try { socket.close(code, why); } catch { /* already closed */ }
  };
  socket.onmessage = (e) => {
    if (typeof e.data !== "string") return shut(1003, "Text frames only");
    const verdict = limiter.frame(e.data.length);
    if (verdict === "close") return shut(e.data.length > MAX_FRAME ? 1009 : 1008, e.data.length > MAX_FRAME ? "Message too big" : "Too many messages");
    if (verdict === "drop") return;
    let msg: { type?: string; r?: unknown; b?: unknown; [k: string]: unknown };
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    const kind = limiter.kind(msg.type);
    if (kind === "close") return shut(1008, "Too many messages");
    if (kind === "drop") return;
    if (!room) return;
    const m = [...room.members.values()].find((x) => x.socket === socket);
    if (!m) return;
    switch (msg.type) {
      case "in":
        room.input(m, msg);
        break;
      case "ping":
        socket.send(JSON.stringify({ type: "pong", id: msg.id }));
        break;
      case "seat":
        if (SEATS.includes(msg.seat as Seat) && room.seatLimit.take()) {
          room.seat(m, msg.seat as Seat);
          socket.send(JSON.stringify({ type: "seat", seat: m.seat }));
          for (const other of room.members.values()) if (other !== m && other.socket) other.socket.send(JSON.stringify({ type: "seat", seat: other.seat }));
        }
        break;
      case "again":
        if (room.state.phase === "ended") {
          room.newFlight();
          for (const other of room.members.values()) if (other.socket) other.socket.send(JSON.stringify(room.welcome(other)));
        }
        break;
      case "name":
        m.name = cleanName(String(msg.name ?? ""));
        break;
      case "deck":
        socket.send(JSON.stringify(deckFor(room)));
        break;
    }
  };

  socket.onclose = () => room?.leave(socket);
  return response;
}

// When the platform retires this instance, save every room to Blobs, then tell
// every client to reconnect. Code 1012 ("service restart") makes them come
// straight back; the next instance finds each room in Blobs and carries on.
let finalSave: Promise<void> | null = null;
const saveOnce = () => (finalSave ??= saveAll(1500));

process.once("SIGTERM", () => {
  // If nothing else handles SIGTERM, keep the default (exit) once rooms are saved.
  const alone = process.listenerCount("SIGTERM") === 0;
  void saveOnce().finally(() => {
    if (alone) process.kill(process.pid, "SIGTERM");
  });
});

onShutdown(async ({ drained }) => {
  await saveOnce();
  for (const ws of getWebSockets()) {
    try {
      ws.close(1012, "Server instance restarting");
    } catch {
      /* already closed */
    }
  }
  await drained;
});

export const config = { path: ["/api/*"] };
