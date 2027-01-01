import assert from "node:assert/strict";
import { test } from "node:test";
import { rig, window_ } from "../helpers.js";

test("unknown tools are rejected without prompting", async () => {
  const r = rig();
  for (const name of ["run_shell", "delete_file", "__proto__", "constructor"]) assert.equal((await r.run(name)).ok, false);
  assert.equal(r.approver.asked.length, 0);
  assert.deepEqual(r.driver.calls, []);
});

test("invalid input and out-of-range coordinates are rejected", async () => {
  const r = rig();
  await r.run("view_screen");
  r.driver.calls.length = 0;
  for (const [name, args] of [
    ["left_click", { x: 1001, y: 1 }], ["left_click", { x: -1, y: 1 }], ["left_click", { x: 5 }], ["left_click", { x: "5", y: 1 }],
    ["left_click", { x: 1, y: 1, extra: 1 }], ["move_mouse", {}], ["type_text", { text: "" }], ["type_text", { text: "a\u202eb" }],
    ["scroll", { direction: "in", amount: 1 }], ["wait", { milliseconds: 999999 }], ["view_region", { left: 500, top: 0, right: 100, bottom: 100 }],
    ["open_url", { url: "file:///c:/windows" }], ["open_url", { url: "https://u:p@example.com" }],
  ] as [string, Record<string, unknown>][]) assert.equal((await r.run(name, args)).ok, false, `${name} ${JSON.stringify(args)}`);
  assert.deepEqual(r.driver.calls, []);
});

test("coordinates need a prior screenshot", async () => {
  const r = rig();
  const out = await r.run("left_click", { x: 1, y: 1 });
  assert.match(out.text, /view_screen/);
  assert.deepEqual(r.driver.calls, []);
});

test("screen access needs consent; follow-up screenshots need an explicit grant", async () => {
  const r = rig();
  assert.ok((await r.run("view_screen")).imageDataUrl);
  assert.equal(r.approver.asked.length, 1);
  const click = await r.run("left_click", { x: 500, y: 500 });
  assert.equal(click.ok, true);
  assert.equal(click.imageDataUrl, undefined);
  r.permissions.grantScreen(60_000);
  assert.ok((await r.run("left_click", { x: 500, y: 500 })).imageDataUrl);
});

test("desktop pointer events carry physical coordinates and action phases", async () => {
  const r = rig();
  await r.run("view_screen");
  r.permissions.grantStandard(60_000);
  const result = await r.run("move_mouse", { x: 500, y: 500 });
  assert.equal(result.ok, true);
  const pointer = r.seen.filter((event) => event.type === "DESKTOP_POINTER");
  assert.deepEqual(pointer.map((event) => event.payload.phase), ["preview", "running", "complete"]);
  assert.equal(pointer[0]?.payload.x, 960);
  assert.equal(pointer[0]?.payload.y, 540);
  assert.equal(pointer[0]?.payload.action, "move_mouse");
});

test("sensitive actions always ask, even with grants; denial blocks", async () => {
  const r = rig({ answer: false });
  r.permissions.grantStandard(60_000);
  r.permissions.grantScreen(60_000);
  await r.run("view_screen");
  assert.equal((await r.run("move_mouse", { x: 1, y: 1 })).ok, true);
  assert.equal(r.approver.asked.length, 0);
  for (const [name, args] of [["left_click", {}], ["type_text", { text: "سلام" }], ["press_key", { key: "enter" }], ["open_url", { url: "https://example.com" }]] as [string, Record<string, unknown>][])
    assert.equal((await r.run(name, args)).ok, false);
  assert.equal(r.approver.asked.length, 4);
  assert.deepEqual(r.driver.calls, ["capture", "move", "capture"]); // the grant allows a follow-up screenshot
});

test("terminals and restricted key combinations are blocked before approval", async () => {
  const r = rig();
  r.driver.foreground = window_("WindowsTerminal");
  assert.equal((await r.run("type_text", { text: "del *" })).ok, false);
  assert.equal((await r.run("press_key", { key: "enter" })).ok, false);
  assert.equal((await r.run("right_click")).ok, false);
  r.driver.foreground = window_();
  for (const args of [{ key: "r", modifiers: ["meta"] }, { key: "delete", modifiers: ["shift"] }, { key: "t", modifiers: ["ctrl", "alt"] }, { key: "escape", modifiers: ["ctrl"] }])
    assert.equal((await r.run("press_key", args)).ok, false);
  assert.equal(r.approver.asked.length, 0);
  assert.deepEqual(r.driver.calls, []);
});

test("fail closed: timeout, crashing approver, disconnect and deadline", async () => {
  for (const options of [{ answer: "hang" as const, approvalTimeoutMs: 20 }, { answer: "throw" as const }, { deadlineMs: -1 }]) {
    const r = rig(options);
    assert.equal((await r.run("open_url", { url: "https://example.com" })).ok, false);
    assert.deepEqual(r.driver.calls, []);
  }
  const r = rig({ answer: "hang", approvalTimeoutMs: 10_000 });
  const running = r.run("type_text", { text: "a" });
  const queued = r.run("type_text", { text: "b" });
  setTimeout(() => r.dispatcher.cancelAll(), 20);
  assert.equal((await running).ok, false);
  assert.equal((await queued).ok, false);
  assert.deepEqual(r.driver.calls, []);
});

test("duplicate ids run once and the queue is bounded", async () => {
  const r = rig();
  await r.run("open_url", { url: "https://example.com" }, "same");
  assert.equal((await r.run("open_url", { url: "https://example.com" }, "same")).ok, false);
  assert.equal(r.driver.calls.length, 1);
  const results = await Promise.all(Array.from({ length: 8 }, () => r.run("wait", { milliseconds: 50 })));
  assert.equal(results.filter((x) => x.ok).length, 5);
});

test("capture errors are reported and the engine keeps working", async () => {
  const r = rig();
  r.driver.failCapture = true;
  assert.equal((await r.run("view_screen")).ok, false);
  assert.ok(r.seen.some((e) => e.type === "TOOL_FAILED"));
  r.driver.failCapture = false;
  assert.equal((await r.run("view_screen")).ok, true);
});

test("screen policy deny wins over grants and approval", async () => {
  const r = rig({ screen: "deny" });
  r.permissions.grantScreen(60_000);
  assert.equal((await r.run("view_screen")).ok, false);
  assert.equal(r.approver.asked.length, 0);
});
