import { upgradeWebSocket } from "@netlify/server";
let n = 0;
export default async (req: Request) => {
  if (req.headers.get("upgrade") === "websocket") {
    const { socket, response } = upgradeWebSocket(req);
    socket.onmessage = (e) => socket.send(`echo ${++n}: ${e.data}`);
    return response;
  }
  return Response.json({ ok: true, n });
};
export const config = { path: ["/api/*"] };
