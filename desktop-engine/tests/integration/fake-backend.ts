/** A local stand-in for the backend: real HTTP and a real WebSocket. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

export
async function backend() {
  const server = createServer((req, res) => {
    const reply = (body: object) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (req.url === "/api/pair") return void reply({ token: "session-token", expiresIn: 600 });
    if (req.url === "/api/live/session") return void reply({ interactionId: "i", authToken: "a", transport: "webrtc", model: "m" });
    // /api/chat is deliberately left open, like a long model turn.
  });
  const sockets = new WebSocketServer({ server, path: "/agent" });
  let agent!: WebSocket;
  const results: any[] = [];
  const connected = new Promise<void>((resolve) => sockets.on("connection", (ws) => {
    agent = ws;
    ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "tool.result") results.push(m); });
    resolve();
  }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, connected,
    execute: (id: string, name = "open_url", args: object = { url: "https://example.com" }) => agent.send(JSON.stringify({ type: "tool.execute", id, name, args })),
    async result(id: string) {
      for (let i = 0; i < 200; i++) {
        const found = results.find((r) => r.id === id);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no result for ${id}`);
    },
    close: () => { sockets.clients.forEach((c) => c.terminate()); server.closeAllConnections(); server.close(); },
  };
}
