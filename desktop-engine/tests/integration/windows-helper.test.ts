/**
 * The real PowerShell helper. On Windows this exercises read-only desktop operations.
 * Elsewhere, set REPLIC_PWSH to a PowerShell 7 binary to check that the script loads and speaks the protocol.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { HelperProcess } from "../../src/computer/helper-process.js";
import { createWindowsHelper, WindowsDriver } from "../../src/computer/windows-driver.js";
import { childEnv } from "../../src/security/child-env.js";

const windows = process.platform === "win32";
const pwsh = process.env.REPLIC_PWSH;
const script = fileURLToPath(new URL("../../../native/windows/replic-helper.ps1", import.meta.url));

test("helper script loads, answers and reports errors", { skip: !windows && !pwsh, timeout: 90_000 }, async () => {
  const helper = windows ? createWindowsHelper(60_000)
    : new HelperProcess(() => spawn(pwsh!, ["-NoProfile", "-NonInteractive", "-File", script], { env: childEnv() }), 60_000);
  try {
    assert.equal(await helper.call("ping", {}, 60_000), "pong");
    await assert.rejects(helper.call("nope", {}), /Unknown operation/);
    assert.equal(await helper.call("ping", {}), "pong");
  } finally { helper.dispose(); }
});

test("read-only desktop operations on real Windows", { skip: !windows, timeout: 90_000 }, async () => {
  const driver = new WindowsDriver(createWindowsHelper(60_000));
  try {
    const [monitor] = await driver.monitors();
    assert.ok(monitor);
    const shot = await driver.capture(monitor, { maxDim: 640, quality: 50, maxBytes: 500_000 });
    assert.ok(shot.base64.length > 100);
    const pointer = await driver.cursor();
    assert.ok(Number.isInteger(pointer.x) && Number.isInteger(pointer.y));
    await driver.controlAt(pointer); // null is a valid answer; an error is not
    await driver.controlAt(null);
    assert.ok(Array.isArray(await driver.controls(20)));
  } finally { driver.dispose(); }
});

test("helper fail-safe, pointer check and control walk (stand-in Windows types)", { skip: windows || !pwsh, timeout: 90_000 }, () => {
  const harness = fileURLToPath(new URL("../../../tests/integration/helper-logic.ps1", import.meta.url));
  const run = spawnSync(pwsh!, ["-NoProfile", "-NonInteractive", "-File", harness, "-Script", script], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});
