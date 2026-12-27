import test from "node:test";
import assert from "node:assert/strict";
import { ReplicEngine } from "../../src/core/engine.js";
import type { Config } from "../../src/config/config.js";
import type { AIProvider } from "../../src/providers/types.js";
import type { MediaHost } from "../../src/live/media-host.js";
import { FakeApprover, FakeDriver } from "../helpers.js";

const config: Config = {
  backendUrl: "https://localhost",
  agentToken: "test-token",
  authMode: "shared-token-dev",
  screenPolicy: "ask",
  monitor: null,
  autoPair: false,
  uiElements: true,
  approvalTimeoutMs: 100,
  toolDeadlineMs: 5_000,
  helperIdleMs: 5_000,
  browserPath: null,
  logLevel: "error",
  logFile: null,
};

const provider: AIProvider = {
  id: "test",
  async chat() { return { role: "assistant", content: "ok" }; },
  async createLiveSession() { return { provider: "test", transport: "webrtc", interactionId: "i", authToken: "ephemeral", model: "test", language: "fa", expiresAt: Date.now() + 60_000 }; },
  async executeLiveTool() { return { ok: true, text: "ok" }; },
};

const host: MediaHost = {
  async start() {}, setMuted() {}, silence() {}, sendFunctionResult() {}, async stop() {},
};

 test("UI screen capture is denied until the local approver allows it", async () => {
  const driver = new FakeDriver();
  const engine = new ReplicEngine(config, { driver, approver: new FakeApprover(false), provider, createMediaHost: () => host });
  await assert.rejects(engine.captureScreen(), /denied/);
  assert.deepEqual(driver.calls, []);
  await engine.stop();
});

test("UI screen capture runs only after local approval", async () => {
  const driver = new FakeDriver();
  const engine = new ReplicEngine(config, { driver, approver: new FakeApprover(true), provider, createMediaHost: () => host });
  const capture = await engine.captureScreen();
  assert.equal(capture.width, 100);
  assert.deepEqual(driver.calls, ["capture"]);
  await engine.stop();
});
