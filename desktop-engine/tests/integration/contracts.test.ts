import test from "node:test";
import assert from "node:assert/strict";
import { EventBus, validatePayload } from "../../src/events/event-bus.js";

test("event bus validates and sequences public engine events", () => {
  const bus = new EventBus();
  const seen: number[] = [];
  bus.subscribe((event) => seen.push(event.seq));
  bus.emit("ENGINE_STARTED", { version: "test" });
  bus.emit("ENGINE_STOPPED", { reason: "test" });
  assert.deepEqual(seen, [1, 2]);
  assert.equal(validatePayload("ENGINE_STARTED", { version: "test", unexpected: true }), false);
  assert.equal(validatePayload("DESKTOP_POINTER", {
    phase: "preview", action: "move_mouse", x: 1, y: 2, x2: 1, y2: 2, hasEnd: false,
  }), true);
  assert.equal(validatePayload("DESKTOP_POINTER", { phase: "preview", action: "move_mouse", x: "1" }), false);
});
