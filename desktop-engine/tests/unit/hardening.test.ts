import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HelperProcess } from "../../src/computer/helper-process.js";
import { releaseAfter } from "../../src/computer/windows-driver.js";
import { VERSION } from "../../src/core/engine.js";
import { childEnv } from "../../src/security/child-env.js";
import { isOwnWindow } from "../../src/security/policy.js";
import { window_ } from "../helpers.js";

test("child processes get an allowlisted environment", () => {
  const env = childEnv({
    Path: "p", SystemRoot: "r", TEMP: "t", LOCALAPPDATA: "l",
    AGENT_SHARED_TOKEN: "s", GEMINI_API_KEY: "k", GITHUB_TOKEN: "g", HTTPS_PROXY: "http://u:pw@host", NODE_OPTIONS: "--x",
  });
  assert.deepEqual(Object.keys(env).sort(), ["LOCALAPPDATA", "Path", "SystemRoot", "TEMP"]);
});

test("registered UI processes are off limits whatever their title", () => {
  assert.ok(isOwnWindow(window_("electron", { pid: 4242 }), new Set([4242])));
  assert.ok(!isOwnWindow(window_("electron", { pid: 4243 }), new Set([4242])));
});

/** Never answers input operations, so they can be interrupted; reports every request on stderr. */
const STUCK = `require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const r = JSON.parse(Buffer.from(line, "base64"));
  process.stderr.write(JSON.stringify(r) + "\\n");
  if (!["drag", "key", "hang"].includes(r.op))
    process.stdout.write("@@R " + Buffer.from(JSON.stringify({ id: r.id, ok: true, result: true })).toString("base64") + "\\n");
});`;

function stuckHelper() {
  const seen: any[] = [];
  let launches = 0;
  const helper = new HelperProcess(() => {
    launches++;
    const child = spawn(process.execPath, ["-e", STUCK]);
    child.stderr.on("data", (d) => seen.push(...d.toString().trim().split("\n").map((l: string) => JSON.parse(l))));
    return child;
  }, 60_000, releaseAfter);
  return { helper, seen, launches: () => launches };
}

const until = async (condition: () => boolean) => {
  for (let i = 0; !condition(); i++) { assert.ok(i < 500, "condition not reached"); await new Promise((r) => setTimeout(r, 10)); }
};

test("a helper killed in mid-drag is followed by one that releases the buttons", async () => {
  const h = stuckHelper();
  await assert.rejects(h.helper.call("drag", {}, 600), { code: "OUTCOME_UNKNOWN" });
  await until(() => h.seen.some((r) => r.op === "release"));
  assert.equal(h.seen.find((r) => r.op === "release").buttons, true);
  assert.equal(h.launches(), 2);
  h.helper.dispose();
});

test("cancelling an in-flight desktop mutation reports unknown outcome and releases inputs", async () => {
  const h = stuckHelper();
  const controller = new AbortController();
  const pending = h.helper.call("drag", {}, 10_000, controller.signal);
  await until(() => h.seen.some((r) => r.op === "drag"));
  controller.abort();
  await assert.rejects(pending, { code: "OUTCOME_UNKNOWN" });
  await until(() => h.seen.some((r) => r.op === "release"));
  assert.equal(h.seen.find((r) => r.op === "release").buttons, true);
  h.helper.dispose();
});

test("cancelling a read-only request cannot hide an interrupted mutation in the same helper", async () => {
  const h = stuckHelper();
  const controller = new AbortController();
  const drag = h.helper.call("drag", {}, 10_000);
  const read = h.helper.call("hang", {}, 10_000, controller.signal);
  await until(() => h.seen.some((r) => r.op === "drag") && h.seen.some((r) => r.op === "hang"));
  controller.abort();
  await assert.rejects(read, { code: "CANCELLED" });
  await assert.rejects(drag, { code: "OUTCOME_UNKNOWN" });
  await until(() => h.seen.some((r) => r.op === "release"));
  h.helper.dispose();
});

test("shutting down during a key combo releases those keys, then stops the helper", async () => {
  const h = stuckHelper();
  const pressed = h.helper.call("key", { key: { vk: 67, extended: false }, modifiers: [{ vk: 17, extended: false }] });
  await until(() => h.seen.some((r) => r.op === "key"));
  h.helper.dispose();
  await assert.rejects(pressed, { code: "OUTCOME_UNKNOWN" });
  await until(() => h.seen.some((r) => r.op === "release") && !h.helper.running);
  assert.deepEqual(h.seen.find((r) => r.op === "release").keys.map((k: { vk: number }) => k.vk), [17, 67]);
});

test("shutting down right after a timeout does not cancel the release", async () => {
  const h = stuckHelper();
  await assert.rejects(h.helper.call("drag", {}, 600), { code: "OUTCOME_UNKNOWN" });
  h.helper.dispose();
  await until(() => h.seen.some((r) => r.op === "release") && !h.helper.running);
  assert.equal(h.launches(), 2);
});

test("interrupting a read-only operation starts nothing extra", async () => {
  const h = stuckHelper();
  await assert.rejects(h.helper.call("hang", {}, 300), { code: "TIMEOUT" });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(h.launches(), 1);
});

test("type cleanup includes Unicode code units and Enter/Tab releases", () => {
  const cleanup = releaseAfter("type", { text: "a\n\t😀" });
  assert.ok(cleanup);
  assert.deepEqual(cleanup.params.keys, [{ vk: 13, extended: false }, { vk: 9, extended: false }]);
  assert.deepEqual(cleanup.params.unicode, [97, 0xd83d, 0xde00]);
});

test("package.json, the lockfile and the engine agree on the version", () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8"));
  const lock = read("package-lock.json");
  assert.deepEqual([read("package.json").version, lock.version, lock.packages[""].version], [VERSION, VERSION, VERSION]);
});
