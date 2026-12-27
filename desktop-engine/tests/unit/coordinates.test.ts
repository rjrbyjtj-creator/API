import test from "node:test";
import assert from "node:assert/strict";
import { scaleCoordinate } from "../../src/screen/coordinates.js";

test("normalized desktop coordinates map to first and last pixels", () => {
  assert.equal(scaleCoordinate(0, 1001, 1920), 0);
  assert.equal(scaleCoordinate(1000, 1001, 1920), 1919);
  assert.equal(scaleCoordinate(500, 1001, 101), 50);
});

test("coordinate scaling rejects invalid dimensions", () => {
  assert.throws(() => scaleCoordinate(1, 1, 10));
  assert.throws(() => scaleCoordinate(1, 10, 1));
});
