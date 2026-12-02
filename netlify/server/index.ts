// Sleighwrights server: one long-running Netlify Server process owns every
// sleigh. It holds the rooms in memory, simulates them at 30 Hz and talks to
// every device over WebSockets. Blobs keeps the receipts and tonight's board.

import { getWebSockets, onShutdown, upgradeWebSocket } from "@netlify/server";
import { allSockets, cleanName, createRoom, deckFor, getRoom, roomCount, stats, type Room, type Seat } from "./rooms.ts";
import { getBoard, loadReceipt } from "./receipts.ts";
import { TICK_HZ, makeWorld } from "./sim.ts";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const SEATS: Seat[] = ["reins", "brake", "spectator"];

export default async (req: Request) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (path === "/api/ws") {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "Expected a WebSocket upgrade" }, 426);
    return connect(req, url);
  }
  if (path === "/api/health") {
    return json({ ok: true, uptime: Math.floor(process.uptime()), rooms: roomCount(), sockets: allSockets(), flights: stats.flights, tickHz: TICK_HZ });
  }
  if (path === "/api/town") {
    // Tonight's town for the start screen: same street for everyone, changes daily.
    const day = Math.floor(Date.now() / 86_400_000);
    return json({ world: makeWorld(day * 7919 + 17) });
  }
  if (path === "/api/board") {
    return json({ board: await getBoard() });
  }
  if (path.startsWith("/api/receipt/")) {
    const r = await loadReceipt(path.slice("/api/receipt/".length));
    return r ? json({ receipt: r }) : json({ error: "No receipt with that id" }, 404);
  }
  if (path.startsWith("/api/room/")) {
    const room = getRoom(path.slice("/api/room/".length));
    return room ? json({ code: room.code, crew: room.connected().length }) : json({ error: "No flight with that code" }, 404);
  }
  return json({ error: "Not found" }, 404);
};

function connect(req: Request, url: URL): Response {
  const { socket, response } = upgradeWebSocket(req, { idleTimeout: 30 });
  const cid = (url.searchParams.get("cid") ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40) || crypto.randomUUID();
  const name = cleanName(url.searchParams.get("name"));
  const seatParam = url.searchParams.get("seat") as Seat | null;
  const want = seatParam && SEATS.includes(seatParam) ? seatParam : null;
  const code = (url.searchParams.get("room") ?? "").toUpperCase();

  let room: Room | undefined | null;
  socket.onopen = () => {
    if (url.searchParams.get("create") === "1") {
      room = createRoom();
      if (!room) {
        socket.send(JSON.stringify({ type: "error", message: "The sky is full right now. Try again in a minute." }));
        socket.close(4003, "full");
        return;
      }
    } else {
      room = /^[A-Z]{4}$/.test(code) ? getRoom(code) : undefined;
      if (!room) {
        socket.send(JSON.stringify({ type: "gone", code }));
        socket.close(4004, "no such room");
        return;
      }
    }
    const member = room.join(socket, cid, name, want);
    if (!member) {
      socket.send(JSON.stringify({ type: "error", message: "This flight already has ten devices on it." }));
      socket.close(4003, "full");
    }
  };

  socket.onmessage = (e) => {
    if (!room || typeof e.data !== "string" || e.data.length > 512) return;
    let msg: { type?: string; r?: unknown; b?: unknown; [k: string]: unknown };
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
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
        if (SEATS.includes(msg.seat as Seat)) {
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

// When the platform retires this instance, tell every client to reconnect.
// Code 1012 ("service restart") makes them reconnect straight away; the new
// instance starts with no rooms, and the client explains that plainly.
onShutdown(async ({ drained }) => {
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
