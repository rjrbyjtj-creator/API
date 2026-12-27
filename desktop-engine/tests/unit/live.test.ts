import assert from "node:assert/strict";
import { test } from "node:test";
import { AudioInputManager, AudioOutputManager } from "../../src/audio/audio-manager.js";
import { ReplicError } from "../../src/core/errors.js";
import { EventBus } from "../../src/events/event-bus.js";
import { LiveEngine } from "../../src/live/live-engine.js";
import type { MediaHost, MediaHostHandlers } from "../../src/live/media-host.js";
import type { AIProvider, LiveToolResult } from "../../src/providers/types.js";
import { quietLogger } from "../helpers.js";

const tick = () => new Promise((r) => setTimeout(r, 20));

function setup(options: { hostFails?: boolean; rateLimited?: number; cooldownMs?: number } = {}) {
  let sessions = 0, toolCalls = 0, limited = options.rateLimited ?? 0;
  const results: [string, LiveToolResult][] = [];
  const hosts: { handlers?: MediaHostHandlers; stopped: boolean }[] = [];
  const seen: string[] = [];
  const events = new EventBus();
  events.subscribe((e) => seen.push(e.type));
  const provider: AIProvider = {
    id: "fake",
    chat: async () => ({ role: "assistant", content: "" }),
    createLiveSession: async () => { sessions++; return { provider: "fake", transport: "webrtc", interactionId: "i", authToken: "a", model: "m", language: "fa-IR" }; },
    executeLiveTool: async () => { if (limited-- > 0) throw new ReplicError("RATE_LIMITED", "slow down"); toolCalls++; return { ok: true, text: "done" }; },
  };
  const live = new LiveEngine({
    provider, events, input: new AudioInputManager(events), output: new AudioOutputManager(events), logger: quietLogger(),
    isToolAllowed: (n) => n === "wait", cooldownMs: options.cooldownMs ?? 0, toolGapMs: 1,
    createHost: (): MediaHost => {
      const state: (typeof hosts)[number] = { stopped: false };
      hosts.push(state);
      return {
        start: async (_c, handlers) => { state.handlers = handlers; if (options.hostFails) throw new ReplicError("DRIVER", "no microphone"); handlers.onMicStarted(); },
        setMuted: () => {}, silence: () => {},
        sendFunctionResult: (id, _n, r) => results.push([id, r]),
        stop: async () => { state.stopped = true; },
      };
    },
  });
  return { live, hosts, results, seen, sessions: () => sessions, toolCalls: () => toolCalls };
}

test("concurrent starts create one session; stop releases it", async () => {
  const s = setup();
  await Promise.all([s.live.start(), s.live.start(), s.live.start()]);
  await s.live.start();
  assert.equal(s.sessions(), 1);
  assert.equal(s.hosts.length, 1);
  await s.live.stop();
  assert.ok(s.hosts[0]!.stopped);
  assert.deepEqual(s.seen, ["AUDIO_INPUT_STARTED", "LIVE_STARTED", "AUDIO_INPUT_STOPPED", "LIVE_STOPPED"]);
});

test("stop during start cancels cleanly", async () => {
  const s = setup();
  const starting = s.live.start();
  await s.live.stop();
  await assert.rejects(starting, { code: "CANCELLED" });
  assert.equal(s.live.state, "idle");
  assert.equal(s.hosts.length, 0);
});

test("audio errors leave the engine idle and reusable", async () => {
  const s = setup({ hostFails: true });
  await assert.rejects(s.live.start(), /no microphone/);
  assert.equal(s.live.state, "idle");
  assert.ok(s.hosts[0]!.stopped);
});

test("session cooldown is enforced locally", async () => {
  const s = setup({ cooldownMs: 15_000 });
  await s.live.start();
  await s.live.stop();
  await assert.rejects(s.live.start(), { code: "RATE_LIMITED" });
});

test("tool bridge: allowlist, de-duplication, 429 retry, one output stream", async () => {
  const s = setup({ rateLimited: 1 });
  await s.live.start();
  const h = s.hosts[0]!.handlers!;
  h.onFunctionCall({ id: "1", name: "rm", args: {} });
  h.onFunctionCall({ id: "2", name: "wait", args: {} });
  h.onFunctionCall({ id: "2", name: "wait", args: {} });
  await tick();
  assert.equal(s.toolCalls(), 1);
  assert.deepEqual(s.results.map(([id, r]) => [id, r.ok]), [["1", false], ["2", true]]);
  h.onOutput("start"); h.onOutput("start"); h.onOutput("interrupted");
  assert.equal(s.seen.filter((e) => e === "AUDIO_OUTPUT_STARTED").length, 1);
  h.onClosed("window closed");
  await tick();
  assert.equal(s.live.state, "idle");
});
