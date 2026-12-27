import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadConfig } from "../../src/config/config.js";
import { EventBus, validatePayload } from "../../src/events/event-bus.js";
import { PermissionManager } from "../../src/permissions/permission-manager.js";
import { checkKeyCombo, checkText, isProtectedWindow } from "../../src/security/policy.js";
import { ToolRegistry } from "../../src/tools/registry.js";
import { parseServerMessage } from "../../src/transport/protocol.js";
import { FakeApprover, quietLogger, window_ } from "../helpers.js";

test("tool allowlist matches the backend's declarations", () => {
  const path = new URL("../../../tests/fixtures/backend-tools.json", import.meta.url);
  const backend = JSON.parse(readFileSync(path, "utf8")) as { function: { name: string; parameters: { properties: Record<string, { type: string; minimum?: number; maximum?: number }>; required: string[] } } }[];
  const registry = new ToolRegistry();
  assert.deepEqual(registry.names().sort(), backend.map((t) => t.function.name).sort());
  for (const { function: f } of backend) {
    const local = registry.get(f.name)!.schema;
    assert.deepEqual(Object.keys(local.properties).sort(), Object.keys(f.parameters.properties).sort(), f.name);
    assert.deepEqual([...local.required].sort(), [...f.parameters.required].sort(), f.name);
    for (const [key, value] of Object.entries(f.parameters.properties)) assert.equal(local.properties[key]!.type, value.type);
  }
});

test("secrets never reach the log", () => {
  const lines: string[] = [];
  const log = quietLogger(lines);
  log.redactor.register("super-secret-shared-token");
  log.error("failed with super-secret-shared-token and Bearer abc.def", {
    token: "t0k", authToken: "auth_tokens/xyz", pairingCode: "123456", imageDataUrl: "data:image/jpeg;base64,AAAA",
    nested: { error: new Error("key AIzaSyA1234567890abcdefgh super-secret-shared-token") }, text: "my password",
  });
  for (const secret of ["super-secret-shared-token", "abc.def", "t0k", "xyz", "123456", "AAAA", "AIzaSy", "my password"])
    assert.ok(!lines[0]!.includes(secret), secret);
});

test("events are validated and a failing listener is isolated", () => {
  let failures = 0;
  const bus = new EventBus(() => failures++);
  let got = 0;
  bus.subscribe(() => { throw new Error("ui crashed"); });
  bus.on("LIVE_STOPPED", () => got++);
  bus.emit("LIVE_STOPPED", { reason: "user" });
  assert.equal(got, 1);
  assert.equal(failures, 1);
  assert.throws(() => bus.emit("LIVE_STOPPED", { reason: 1 } as never));
  assert.equal(validatePayload("toString", {}), false);
});

test("WebSocket messages are validated", () => {
  assert.equal(parseServerMessage('{"type":"tool.execute","id":"a","name":"wait","args":{}}')?.type, "tool.execute");
  assert.equal(parseServerMessage('{"type":"pair.code","code":"123456","expiresAt":1}')?.type, "pair.code");
  for (const bad of ["x", "null", "[]", '{"type":"shell","cmd":"dir"}', '{"type":"tool.execute","id":"a","name":"wait","args":[]}', '{"type":"pair.code","code":"12","expiresAt":1}', "x".repeat(70_000)])
    assert.equal(parseServerMessage(bad), null);
});

test("configuration requires a token and HTTPS", () => {
  assert.throws(() => loadConfig({}));
  assert.throws(() => loadConfig({ REPLIC_AUTH_MODE: "shared-token-dev", AGENT_SHARED_TOKEN: "x", REPLIC_BACKEND_URL: "http://example.com" }));
  assert.throws(() => loadConfig({ REPLIC_AUTH_MODE: "shared-token-dev", AGENT_SHARED_TOKEN: "x", REPLIC_TOOL_DEADLINE_MS: "60000" }));
  assert.throws(() => loadConfig({ AGENT_SHARED_TOKEN: "x" }), /REPLIC_AUTH_MODE/);
  assert.equal(loadConfig({ REPLIC_AUTH_MODE: "shared-token-dev", AGENT_SHARED_TOKEN: "x" }).backendUrl, "https://api-i81g.onrender.com");
});

test("protected windows, keys and Persian text", () => {
  for (const name of ["cmd", "PowerShell", "pwsh.exe", "regedit"]) assert.ok(isProtectedWindow(window_(name)));
  assert.ok(isProtectedWindow(window_("explorer", { className: "#32770", title: "Run" })));
  assert.ok(!isProtectedWindow(window_("explorer")));
  assert.equal(checkKeyCombo("C", ["Control"]).label, "ctrl+c");
  assert.equal(checkText("می‌روم\r\nخانه"), "می‌روم\nخانه"); // ZWNJ kept
});

test("grants expire and are capped at 30 minutes", async () => {
  let now = 0;
  const p = new PermissionManager("ask", new FakeApprover(false), () => now);
  p.grantScreen(10 ** 12);
  now = 30 * 60_000 - 1;
  assert.ok(p.screenGranted());
  now += 2;
  assert.ok(!p.screenGranted());
  p.grantScreen(Number.NaN);
  assert.ok(!p.screenGranted());
  const restricted = await p.authorize({ requestId: "1", tool: "x", level: "RESTRICTED", screen: false, summary: "" }, 10, new AbortController().signal);
  assert.equal(restricted.allowed, false);
  const noApprover = await new PermissionManager("ask", null).authorize({ requestId: "1", tool: "x", level: "SENSITIVE", screen: false, summary: "" }, 10, new AbortController().signal);
  assert.equal(noApprover.allowed, false);
});
