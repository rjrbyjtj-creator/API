import test from "node:test";
import assert from "node:assert/strict";
import { childProcessEnvironment } from "../../src/security/child-env.js";

test("child environment contains only required OS variables", () => {
  const env = childProcessEnvironment({
    SystemRoot: "C:\\Windows", PATH: "C:\\Windows\\System32",
    AGENT_SHARED_TOKEN: "must-not-leak", GEMINI_API_KEY: "must-not-leak",
    REPLIC_SESSION_TOKEN: "must-not-leak", RANDOM_SECRET: "must-not-leak",
  });
  assert.equal(env.SystemRoot, "C:\\Windows");
  assert.equal(env.PATH, "C:\\Windows\\System32");
  assert.equal(env.AGENT_SHARED_TOKEN, undefined);
  assert.equal(env.GEMINI_API_KEY, undefined);
  assert.equal(env.REPLIC_SESSION_TOKEN, undefined);
  assert.equal(env.RANDOM_SECRET, undefined);
});
