import type { AudioInputManager, AudioOutputManager } from "../audio/audio-manager.js";
import { ReplicError, toReplicError } from "../core/errors.js";
import type { EventBus } from "../events/event-bus.js";
import type { Logger } from "../logging/logger.js";
import type { AIProvider, LiveToolCall, LiveToolResult } from "../providers/types.js";
import type { MediaHost, MediaHostHandlers } from "./media-host.js";

export type LiveState = "idle" | "starting" | "active" | "stopping";

export interface LiveDeps {
  provider: AIProvider;
  createHost(): MediaHost;
  events: EventBus;
  input: AudioInputManager;
  output: AudioOutputManager;
  logger: Logger;
  isToolAllowed(name: string): boolean;
  /** Called as soon as an active call starts closing, whatever the reason. */
  onEnded?(): void;
  /** Backend limits: one session per 15 s, one tool call per 250 ms. */
  cooldownMs?: number;
  toolGapMs?: number;
  now?: () => number;
}

/** Call state machine. It knows nothing about panels, orbs or animations. */
export class LiveEngine {
  private current: LiveState = "idle";
  private generation = 0;
  private host: MediaHost | null = null;
  private abort = new AbortController();
  private starting: Promise<void> | null = null;
  private stopping: Promise<void> | null = null;
  private lastCreated = -Infinity;
  private calls = new Set<string>();
  private toolChain: Promise<void> = Promise.resolve();

  constructor(private readonly deps: LiveDeps) {}

  get state(): LiveState { return this.current; }

  start(): Promise<void> {
    if (this.current === "active") return Promise.resolve();
    if (this.current === "starting") return this.starting!;
    if (this.current === "stopping") return Promise.reject(new ReplicError("STATE", "The previous call is still closing"));
    const now = this.deps.now ?? Date.now;
    const wait = this.lastCreated + (this.deps.cooldownMs ?? 15_000) - now();
    if (wait > 0) return Promise.reject(new ReplicError("RATE_LIMITED", `Wait ${Math.ceil(wait / 1000)}s before starting another call`));

    const generation = ++this.generation;
    this.current = "starting";
    this.abort = new AbortController();
    this.calls = new Set();
    const signal = this.abort.signal;
    const ensureCurrent = (): void => { if (generation !== this.generation) throw new ReplicError("CANCELLED", "Call was cancelled"); };

    this.starting = (async () => {
      const credentials = await this.deps.provider.createLiveSession(signal);
      this.lastCreated = now();
      ensureCurrent();
      const host = this.deps.createHost();
      this.host = host;
      await host.start(credentials, this.handlers(generation), signal);
      ensureCurrent();
      this.current = "active";
      this.deps.events.emit("LIVE_STARTED", { model: credentials.model });
    })().catch(async (error: unknown) => {
      if (generation === this.generation) await this.stop("start failed");
      throw toReplicError(error, "BACKEND");
    });
    return this.starting;
  }

  stop(reason = "user"): Promise<void> {
    if (this.current === "idle") return Promise.resolve();
    if (this.current === "stopping") return this.stopping!;
    const wasActive = this.current === "active";
    this.generation++;
    this.abort.abort();
    this.current = "stopping";
    if (wasActive) this.deps.onEnded?.();
    const host = this.host;
    this.host = null;
    this.stopping = (async () => {
      try { await host?.stop(); } catch (error) { this.deps.logger.warn("media host did not stop cleanly", { error }); }
      this.deps.output.stopped(true);
      this.deps.input.stopped(reason);
      this.current = "idle";
      if (wasActive) this.deps.events.emit("LIVE_STOPPED", { reason });
    })();
    return this.stopping;
  }

  setMuted(muted: boolean): void {
    this.deps.input.muted = muted;
    this.host?.setMuted(muted);
  }

  silence(): void {
    this.host?.silence();
    this.deps.output.stopped(true);
  }

  private handlers(generation: number): MediaHostHandlers {
    const live = (): boolean => generation === this.generation;
    return {
      onMicStarted: () => { if (live()) { this.deps.input.started(); this.host?.setMuted(this.deps.input.muted); } },
      onOutput: (kind) => {
        if (!live()) return;
        if (kind === "start") this.deps.output.started(this.deps.provider.id);
        else this.deps.output.stopped(kind === "interrupted");
      },
      onFunctionCall: (call) => { if (live()) this.runTool(generation, call); },
      onError: (message) => {
        if (!live()) return;
        this.deps.logger.warn("live error", { reason: message });
        this.deps.events.emit("ENGINE_ERROR", { errorCode: "LIVE", message: message.slice(0, 300) });
      },
      onClosed: (reason) => { if (live()) void this.stop(reason); },
    };
  }

  private runTool(generation: number, call: LiveToolCall): void {
    if (this.calls.has(call.id)) return;
    this.calls.add(call.id);
    const reply = (result: LiveToolResult): void => { if (generation === this.generation) this.host?.sendFunctionResult(call.id, call.name, result); };
    if (!this.deps.isToolAllowed(call.name)) return reply({ ok: false, text: "Tool is not allowed." });

    this.toolChain = this.toolChain.then(async () => {
      const signal = this.abort.signal;
      for (let attempt = 1; generation === this.generation; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, (this.deps.toolGapMs ?? 300) * attempt));
        if (generation !== this.generation) return;
        try {
          return reply(await this.deps.provider.executeLiveTool(call, signal));
        } catch (error) {
          const failure = toReplicError(error, "BACKEND");
          // 429 means the backend refused before running anything, so retrying is safe.
          if (failure.code !== "RATE_LIMITED" || attempt >= 3) return reply({ ok: false, text: failure.message });
        }
      }
    }).catch((error: unknown) => this.deps.logger.error("live tool bridge failed", { error }));
  }
}
