import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { BackendClient } from "../../src/backend/backend-client.js";
import { SessionManager } from "../../src/session/session-manager.js";
import { AgentSocket } from "../../src/transport/agent-socket.js";
import { Backoff } from "../../src/transport/backoff.js";

const hooks = (log: string[]) => ({ onCreated: () => log.push("created"), onExpired: (r: string) => log.push("expired:" + r) });

test("sessions expire", () => {
  let now = 0;
  const log: string[] = [];
  const s = new SessionManager(hooks(log), () => now);
  s.set("tok", 10);
  assert.equal(s.token(), "tok");
  now = 10_001;
  assert.equal(s.token(), null);
  assert.deepEqual(log, ["created", "expired:session lifetime ended"]);
  s.clear();
});

test("401 invalidates the session and POSTs are not retried", async () => {
  const log: string[] = [];
  const session = new SessionManager(hooks(log));
  let calls = 0;
  const client = new BackendClient("https://x.test", session, (async () => { calls++; return new Response('{"error":"nope"}', { status: 401 }); }) as typeof fetch);
  await assert.rejects(client.status(), /Not paired/);
  session.set("tok", 100);
  await assert.rejects(client.request("POST", "/api/chat", { body: {} }), { code: "UNAUTHORIZED" });
  assert.equal(calls, 1);
  assert.equal(session.token(), null);
  await assert.rejects(client.pair("12ab"), { code: "INVALID_INPUT" });
});

test("backoff grows, is capped and ends", () => {
  const b = new Backoff(1000, 4000, 4, () => 1);
  assert.deepEqual([b.next(), b.next(), b.next(), b.next(), b.next()], [1000, 2000, 4000, 4000, null]);
});

async function server(onConnection: (n: number, ws: import("ws").WebSocket) => void, accept: (r: IncomingMessage) => boolean = () => true) {
  const http = createServer();
  const wss = new WebSocketServer({ noServer: true });
  let n = 0;
  http.on("upgrade", (req, socket, head) => {
    if (!accept(req)) return void socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(++n, ws));
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const { port } = http.address() as import("node:net").AddressInfo;
  return { url: `ws://127.0.0.1:${port}/agent`, close: () => { wss.clients.forEach((c) => c.terminate()); http.close(); } };
}

function watch(url: string) {
  const closes: { code: number; reason: string; again: boolean }[] = [];
  let opens = 0;
  let resolve!: () => void;
  const final = new Promise<void>((r) => (resolve = r));
  const socket = new AgentSocket({
    url, token: "t", backoff: new Backoff(5, 10, 5), onMessage: () => {},
    onOpen: () => { opens++; },
    onClose: (code, reason, again) => { closes.push({ code, reason, again }); if (!again) resolve(); },
  });
  return { socket, closes, final, opens: () => opens };
}

test("reconnects after a drop, but not after being replaced", async () => {
  const s = await server((n, ws) => setTimeout(() => (n === 1 ? ws.terminate() : ws.close(4001)), 10));
  const w = watch(s.url);
  w.socket.start();
  await w.final;
  assert.equal(w.opens(), 2);
  assert.match(w.closes.at(-1)!.reason, /another agent/);
  w.socket.stop();
  s.close();
});

test("a rejected token is not retried", async () => {
  const s = await server(() => {}, () => false);
  const w = watch(s.url);
  w.socket.start();
  await w.final;
  assert.equal(w.closes.length, 1);
  assert.match(w.closes[0]!.reason, /token rejected/);
  w.socket.stop();
  s.close();
});
