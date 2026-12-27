/** Spawns the real IPC entry point, as a desktop UI would, and drives it through the client. */
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { VERSION } from "../../src/core/engine.js";
import { EngineClient } from "../../src/integration/ipc-client.js";
import { childEnv } from "../../src/security/child-env.js";
import { backend } from "./fake-backend.js";

test("a UI can start the engine, pair, watch events and shut it down", { timeout: 30_000 }, async () => {
  const server = await backend();
  const env = { ...childEnv(), REPLIC_AUTH_MODE: "shared-token-dev", AGENT_SHARED_TOKEN: "shared", REPLIC_BACKEND_URL: server.url };
  const client = EngineClient.launch({ cwd: tmpdir(), env });
  const events: string[] = [];
  try {
    const connected = new Promise<void>((resolve) => client.onEvent((e) => { events.push(e.name); if (e.name === "BACKEND_CONNECTED") resolve(); }));
    await connected;
    await client.call("pair", { code: "123456" });
    const status = (await client.call("status")) as { version: string; backend: boolean; paired: boolean };
    assert.deepEqual([status.version, status.backend, status.paired], [VERSION, true, true]);
    await assert.rejects(client.call("approve"), { code: "INVALID_INPUT" });
    assert.ok(events.includes("ENGINE_STARTED") && events.includes("SESSION_CREATED"));
    assert.equal(await client.close(), 0);
    await assert.rejects(client.call("status"), { code: "STATE" });
  } finally {
    await client.close();
    server.close();
  }
});

test("a configuration error reaches the UI instead of a silent exit", { timeout: 30_000 }, async () => {
  const client = EngineClient.launch({ cwd: tmpdir(), env: childEnv() });
  await assert.rejects(client.call("status"), { code: "CONFIG" });
  assert.equal(await client.close(), 1);
});
