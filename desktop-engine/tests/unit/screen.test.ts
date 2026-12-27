import test from "node:test";
import assert from "node:assert/strict";
import { EventBus } from "../../src/events/event-bus.js";
import { ScreenEngine } from "../../src/screen/screen-engine.js";
import { FakeDriver } from "../helpers.js";

test("screen regions must be ordered and normalized", async () => {
  const driver = new FakeDriver();
  const screen = new ScreenEngine(driver, new EventBus(), () => ({ maxDim: 800, quality: 60, maxBytes: 1000 }));
  await assert.rejects(screen.capture({ left: 500, top: 0, right: 100, bottom: 100 }), /ordered rectangle/);
  await assert.rejects(screen.capture({ left: 0, top: 0, right: 1001, bottom: 100 }), /ordered rectangle/);
  await assert.rejects(screen.capture({ left: 0, top: 0, right: Number.NaN, bottom: 100 }), /ordered rectangle/);
  assert.deepEqual(driver.calls, []);
});
