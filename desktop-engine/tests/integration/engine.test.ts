/** The real engine against a local stand-in for the backend: real HTTP and WebSocket, fake desktop. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../../src/config/config.js";
import { ReplicEngine } from "../../src/core/engine.js";
import { FakeApprover, FakeDriver, quietLogger } from "../helpers.js";
import { backend } from "./fake-backend.js";

const until = async (condition: () => boolean) => { while (!condition()) await new Promise((r) => setTimeout(r, 5)); };

test("tools over the agent socket; ending a call or a chat cancels the waiting approval", { timeout: 10_000 }, async () => {
  const server = await backend();
  const driver = new FakeDriver();
  const approver = new FakeApprover("hang");
  const engine = new ReplicEngine(loadConfig({ REPLIC_AUTH_MODE: "shared-token-dev", AGENT_SHARED_TOKEN: "shared", REPLIC_BACKEND_URL: server.url }), {
    driver, approver, logger: quietLogger(),
    createMediaHost: () => ({ start: async (_c, h) => h.onMicStarted(), setMuted() {}, silence() {}, sendFunctionResult() {}, stop: async () => {} }),
  });
  try {
    engine.start();
    await server.connected;
    await engine.pair("123456");

    await engine.startLive();
    server.execute("live");
    await until(() => approver.asked.length === 1);
    await engine.stopLive();
    assert.match((await server.result("live")).text, /cancelled/i);

    const chat = engine.chat([{ role: "user", content: "hi" }]);
    server.execute("chat");
    await until(() => approver.asked.length === 2);
    assert.equal(engine.cancelChat(), true);
    await assert.rejects(chat, { code: "CANCELLED" });
    assert.equal((await server.result("chat")).ok, false);
    assert.equal(engine.cancelChat(), false);
    assert.deepEqual(driver.calls, []);

    approver.answer = true;
    server.execute("approved");
    assert.equal((await server.result("approved")).ok, true);
    assert.deepEqual(driver.calls, ["url:https://example.com/"]);

    engine.protectProcess(100); // the pid of the fake foreground window: now the desktop UI
    server.execute("own", "left_click", {});
    assert.match((await server.result("own")).text, /own windows/);
    assert.deepEqual(driver.clickedAt, []);
  } finally {
    await engine.stop();
    server.close();
  }
});
