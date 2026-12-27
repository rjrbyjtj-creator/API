/** Runs the real media-host page script against a fake browser and a fake Gemini SDK. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { build } from "esbuild";

const FAKE_SDK = `
export class InteractionWebRTCTransport { constructor(o) { this.stream = o.mediaStream; } setAudioEnabled(v) { globalThis.fake.enabled.push(v); } }
export class GoogleGenAI { constructor() { this.interactions = { connect: async (_id, o) => {
  const queue = []; let wake = () => {}; let ended = false;
  const session = {
    transport: o.transport,
    push(event) { queue.push(event); wake(); },
    detach() { ended = true; wake(); },
    async complete() {}, async send() {},
    async *receive() { while (true) { while (queue.length) yield queue.shift(); if (ended) return; await new Promise((r) => (wake = r)); } },
  };
  globalThis.fake.sessions.push(session); return session;
} }; } }`;

async function host() {
  const entry = fileURLToPath(new URL("../../../web/media-host.ts", import.meta.url));
  const out = await build({
    entryPoints: [entry], bundle: true, write: false, format: "iife", platform: "browser",
    plugins: [{ name: "fake-sdk", setup(b) {
      b.onResolve({ filter: /^@google\/genai$/ }, () => ({ path: "sdk", namespace: "fake" }));
      b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: FAKE_SDK, loader: "js" }));
    } }],
  });
  const sent: Record<string, any>[] = [];
  const microphones: { stopped: boolean; end(): void }[] = [];
  let bridge: any;
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    constructor() { bridge = this; }
    send(data: string) { sent.push(JSON.parse(data)); }
    close() {}
  }
  const getUserMedia = async () => {
    let ended = () => {};
    const mic = { stopped: false, end: () => ended() };
    const track = { stop: () => { mic.stopped = true; }, addEventListener: (_: string, fn: () => void) => { ended = fn; } };
    microphones.push(mic);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  const fake = { sessions: [] as any[], enabled: [] as boolean[] };
  const context = createContext({
    fake, WebSocket: FakeSocket, setTimeout: (fn: () => void) => setTimeout(fn, 1), encodeURIComponent,
    location: { hash: "#token", host: "127.0.0.1:1" }, history: { replaceState() {} },
    document: { getElementById: () => ({ textContent: "", muted: false, srcObject: null, play: async () => {} }) },
    navigator: { mediaDevices: { getUserMedia } }, window: { close() {}, addEventListener() {} },
  });
  runInContext(out.outputFiles[0]!.text, context);
  const command = (c: object) => bridge.onmessage({ data: JSON.stringify(c) });
  return { sent, microphones, fake, command };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

test("a lost microphone is replaced and the same call reconnects, keeping mute", async () => {
  const h = await host();
  h.command({ type: "start", interactionId: "i", authToken: "a", expiresAt: Date.now() + 60_000 });
  await settle();
  h.command({ type: "mute", muted: true });
  h.microphones[0]!.end();
  await settle();
  assert.equal(h.microphones.length, 2);
  assert.ok(h.microphones[0]!.stopped);
  assert.equal(h.fake.sessions.length, 2);
  assert.equal(h.fake.enabled.at(-1), false);
  assert.ok(!h.sent.some((m) => m.type === "closed"));
  h.command({ type: "stop" });
  await settle();
  assert.ok(h.microphones[1]!.stopped);
});

test("a failed interaction status releases the microphone and ends the call", async () => {
  const h = await host();
  h.command({ type: "start", interactionId: "i", authToken: "a", expiresAt: Date.now() + 60_000 });
  await settle();
  h.fake.sessions[0].push({ event_type: "interaction.status_update", status: "in_progress" });
  await settle();
  assert.ok(!h.microphones[0]!.stopped);
  h.fake.sessions[0].push({ event_type: "interaction.status_update", status: "budget_exceeded" });
  await settle();
  assert.ok(h.microphones[0]!.stopped);
  assert.ok(h.sent.some((m) => m.type === "closed" && m.reason === "interaction budget_exceeded"));
});
