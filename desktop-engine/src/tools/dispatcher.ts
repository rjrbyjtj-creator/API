import type { WindowInfo } from "../computer/types.js";
import { isOwnWindow } from "../security/policy.js";
import type { DesktopDriver } from "../computer/types.js";
import { ReplicError, toReplicError } from "../core/errors.js";
import type { EventBus } from "../events/event-bus.js";
import type { Logger } from "../logging/logger.js";
import type { PermissionManager } from "../permissions/permission-manager.js";
import type { ScreenEngine } from "../screen/screen-engine.js";
import { plan, type PointerTarget } from "./actions.js";
import type { ToolRegistry } from "./registry.js";
import { validate } from "./schema.js";

export interface ToolRequest { id: string; name: string; args: Record<string, unknown> }
export interface ToolOutcome { ok: boolean; text: string; imageDataUrl?: string }

const MAX_REFUSALS = 2;
const REFUSAL_MEMORY_MS = 60_000;

export interface DispatcherDeps {
  registry: ToolRegistry;
  driver: DesktopDriver;
  screen: ScreenEngine;
  permissions: PermissionManager;
  events: EventBus;
  logger: Logger;
  approvalTimeoutMs: number;
  deadlineMs: number;
  ownProcesses?: ReadonlySet<number>;
  maxQueue?: number;
  verifyDelayMs?: number;
}

export class ToolDispatcher {
  private tail: Promise<unknown> = Promise.resolve();
  private depth = 0;
  private generation = new AbortController();
  private readonly seen = new Set<string>();
  private readonly refusals = new Map<string, { count: number; until: number }>();

  constructor(private readonly deps: DispatcherDeps) {}

  get pending(): number { return this.depth; }
  /** Cancels the running and queued operations (disconnect, emergency stop, shutdown). */
  cancelAll(): void { this.generation.abort(); this.generation = new AbortController(); }
  /** The user said something new, so an earlier refusal no longer settles a repeated request. */
  newTurn(): void { this.refusals.clear(); }
  /** Resolves once nothing is running or queued. */
  async idle(): Promise<void> { await this.tail; }

  async dispatch(request: ToolRequest): Promise<ToolOutcome> {
    const { registry, events, logger } = this.deps;
    const started = Date.now();
    const ids = { requestId: request.id, tool: request.name };
    const signal = this.generation.signal;
    events.emit("TOOL_REQUESTED", ids);
    try {
      if (this.seen.has(request.id)) throw new ReplicError("BLOCKED", "Duplicate request id; not executed again");
      this.seen.add(request.id);
      if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value!);

      const tool = registry.get(request.name);
      if (!tool) throw new ReplicError("UNKNOWN_TOOL", `Tool is not allowed: ${request.name.slice(0, 40)}`);
      const problem = validate(tool.schema, request.args);
      if (problem) throw new ReplicError("INVALID_INPUT", `Invalid arguments: ${problem}`);
      const planner = plan(tool.name, request.args);
      if (this.depth >= (this.deps.maxQueue ?? 5)) throw new ReplicError("BUSY", "Too many pending desktop operations");
      const key = `${tool.name} ${JSON.stringify(request.args, Object.keys(request.args).sort())}`;

      const outcome = await this.enqueue(async () => {
        let pointer: PointerTarget | undefined;
        const emitPointer = (phase: string): void => {
          if (!pointer) return;
          events.emit("DESKTOP_POINTER", {
            phase, action: pointer.action, x: pointer.x, y: pointer.y,
            x2: pointer.x2, y2: pointer.y2, hasEnd: pointer.hasEnd,
          });
        };
        const check = (): number => {
          if (signal.aborted) throw new ReplicError("CANCELLED", "Operation cancelled");
          const left = this.deps.deadlineMs - (Date.now() - started);
          if (left <= 0) throw new ReplicError("TIMEOUT", "Too late: the backend would no longer see the result");
          return left;
        };
        try {
          check();
          const refused = this.refusals.get(key);
          if (refused && refused.count >= MAX_REFUSALS && Date.now() < refused.until)
            throw new ReplicError("DENIED", "The user already refused this exact action; do not request it again");
          const isOwn = (window: WindowInfo): boolean => isOwnWindow(window, this.deps.ownProcesses);
          const action = await planner({ driver: this.deps.driver, screen: this.deps.screen, signal, isOwn });
          pointer = action.pointer;
          emitPointer("preview");
          const approval = { requestId: request.id, tool: tool.name, level: tool.level, screen: tool.screen, summary: action.summary };
          let asked = false;
          const decision = await this.deps.permissions.authorize(
            approval, Math.min(this.deps.approvalTimeoutMs, check()), signal,
            () => { asked = true; events.emit("TOOL_APPROVAL_REQUIRED", { ...ids, level: tool.level, summary: action.summary }); },
          );
          check();
          if (!decision.allowed) {
            if (asked) this.remember(key);
            throw new ReplicError("DENIED", `User/policy denied ${tool.name}: ${decision.reason}`);
          }
          this.refusals.delete(key);
          await action.confirmTarget?.();
          check();
          emitPointer("running");
          const result = await action.run();
          emitPointer("complete");
          if (!result.mutated) return { ok: true, text: result.text, ...(result.imageDataUrl ? { imageDataUrl: result.imageDataUrl } : {}) };
          return await this.verified(result.text, signal);
        } catch (error) {
          emitPointer("cancelled");
          if (error instanceof ReplicError && error.code === "USER_ABORT") { this.cancelAll(); this.deps.permissions.revokeAll(); }
          throw error;
        }
      });
      events.emit("TOOL_EXECUTED", { ...ids, durationMs: Date.now() - started });
      logger.info("tool executed", { ...ids, level: tool.level, durationMs: Date.now() - started });
      return outcome;
    } catch (error) {
      const failure = toReplicError(error);
      const message = failure.code === "OUTCOME_UNKNOWN"
        ? "Cancellation was requested during a native desktop action. Its final outcome is unknown; inspect the desktop before retrying."
        : failure.message;
      events.emit("TOOL_FAILED", { ...ids, errorCode: failure.code, message });
      logger.warn("tool not executed or failed", { ...ids, errorCode: failure.code, reason: message });
      return { ok: false, text: message };
    }
  }

  private async verified(text: string, signal: AbortSignal): Promise<ToolOutcome> {
    if (!this.deps.permissions.screenGranted()) return { ok: true, text: `${text} No verification screenshot (screen access not granted); call view_screen.` };
    try {
      await new Promise((resolve) => setTimeout(resolve, this.deps.verifyDelayMs ?? 300));
      if (signal.aborted || !this.deps.permissions.screenGranted()) return { ok: true, text };
      const shot = await this.deps.screen.capture(undefined, signal);
      const controls = shot.controls ? `\n${shot.controls}` : "";
      return { ok: true, text: `${text} A screenshot is attached; check it before saying the action worked.${controls}`, imageDataUrl: shot.dataUrl };
    } catch {
      // The action already happened; do not report it as failed, or the model may repeat it.
      return { ok: true, text: `${text} Verification screenshot failed.` };
    }
  }

  private remember(key: string): void {
    const previous = this.refusals.get(key);
    const count = previous && Date.now() < previous.until ? previous.count + 1 : 1;
    this.refusals.set(key, { count, until: Date.now() + REFUSAL_MEMORY_MS });
    if (this.refusals.size > 100) this.refusals.delete(this.refusals.keys().next().value!);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.depth++;
    const run = this.tail.then(job).finally(() => { this.depth--; });
    this.tail = run.catch(() => {});
    return run;
  }
}
