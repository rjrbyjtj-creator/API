import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { loadConfig } from "../../src/config/config.js";
import { ReplicEngine, VERSION } from "../../src/core/engine.js";
import { ReplicError } from "../../src/core/errors.js";
import { EngineFacade } from "../../src/integration/engine-facade.js";
import { serveIpc } from "../../src/integration/ipc-server.js";
import type { ChatMessage } from "../../src/providers/types.js";
import { FakeApprover, FakeDriver, quietLogger } from "../helpers.js";

function ui() {
  const chats: ChatMessage[][] = [];
  const engine = new ReplicEngine(loadConfig({ REPLIC_AUTH_MODE: "shared-token-dev", AGENT_SHARED_TOKEN: "shared" }), {
    driver: new FakeDriver(), approver: new FakeApprover(), logger: quietLogger(),
    provider: {
      id: "fake",
      chat: (messages, signal) => {
        chats.push(messages);
        if (messages.at(-1)!.content !== "wait") return Promise.resolve({ role: "assistant", content: `re ${messages.at(-1)!.content}` });
        return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new ReplicError("CANCELLED", "Request cancelled"))));
      },
      createLiveSession: async () => { throw new Error("unused"); },
      executeLiveTool: async () => { throw new Error("unused"); },
    },
  });
  const input = new PassThrough();
  const output = new PassThrough();
  const messages: any[] = [];
  output.on("data", (d) => messages.push(...d.toString().trim().split("\n").map((l: string) => JSON.parse(l))));
  const closed = serveIpc(new EngineFacade(engine), input, output);
  let id = 0;
  const reply = async (wanted: number | string | null) => {
    for (let i = 0; i < 200; i++) {
      const found = messages.find((m) => m.type === "response" && m.id === wanted);
      if (found) return found;
      await new Promise((r) => setImmediate(r));
    }
    throw new Error(`no reply ${wanted}`);
  };
  const send = (method: string, params?: object) => { input.write(JSON.stringify({ id: ++id, method, ...(params ? { params } : {}) }) + "\n"); return id; };
  const call = (method: string, params?: object) => reply(send(method, params));
  return { engine, input, messages, chats, closed, send, reply, call };
}

test("greets with the version and serves only allowlisted, well-formed requests", async () => {
  const u = ui();
  assert.deepEqual(u.messages[0], { type: "hello", protocol: 1, version: VERSION });
  assert.equal((await u.call("status")).result.version, VERSION);
  for (const [method, params] of [["approve"], ["__proto__"], ["status", { extra: 1 }], ["live.mute", { muted: "yes" }],
    ["permissions.grantScreen", { minutes: 31 }], ["permissions.grantScreen", {}], ["monitors.select", { index: -1 }]] as const)
    assert.equal((await u.call(method, params)).error.code, "INVALID_INPUT", `${method} ${JSON.stringify(params)}`);
  u.input.write("not json\n");
  assert.equal((await u.reply(null)).error.code, "INVALID_INPUT");

  await u.call("permissions.grantScreen", { minutes: 5 });
  await u.call("permissions.grantMouse", { minutes: 5 });
  assert.equal((await u.call("status")).result.screenGranted, true);
  assert.equal((await u.call("status")).result.mouseGranted, true);
  await u.call("permissions.revokeScreen");
  assert.equal((await u.call("status")).result.screenGranted, false);
  assert.equal((await u.call("status")).result.mouseGranted, true);
  await u.call("permissions.revokeMouse");
  assert.equal((await u.call("status")).result.mouseGranted, false);
  await u.call("permissions.revoke");
  assert.equal((await u.call("status")).result.screenGranted, false);
});

test("keeps the conversation, and cancels a running chat", async () => {
  const u = ui();
  assert.equal((await u.call("chat.send", { text: "one" })).result.reply, "re one");
  await u.call("chat.send", { text: "two" });
  assert.deepEqual(u.chats[1]!.map((m) => m.content), ["one", "re one", "two"]);
  await u.call("chat.reset");
  const waiting = u.send("chat.send", { text: "wait" });
  assert.deepEqual((await u.call("chat.cancel")).result, { cancelled: true });
  assert.equal((await u.reply(waiting)).error.code, "CANCELLED");
  assert.deepEqual(u.chats.at(-1)!.map((m) => m.content), ["wait"]);
});

test("events reach the UI without the approval summary", async () => {
  const u = ui();
  u.engine.events.emit("TOOL_APPROVAL_REQUIRED", { requestId: "1", tool: "type_text", level: "SENSITIVE", summary: "secret text" });
  const event = u.messages.find((m) => m.type === "event");
  assert.equal(event.name, "TOOL_APPROVAL_REQUIRED");
  assert.deepEqual(event.data, { requestId: "1", tool: "type_text", level: "SENSITIVE" });
});


test("screen capture over IPC still requires and passes the local permission gate", async () => {
  const u = ui();
  const result = await u.call("screen.capture");
  assert.match(result.result.dataUrl, /^data:image\/jpeg;base64,/);
  assert.equal((await u.call("status")).result.screenGranted, false);
});

test("an oversized message or a closed pipe ends the session", async () => {
  const big = ui();
  big.input.write("x".repeat(70_000));
  assert.equal(await big.closed, "oversized message");
  const gone = ui();
  gone.input.end();
  assert.equal(await gone.closed, "ui disconnected");
});
