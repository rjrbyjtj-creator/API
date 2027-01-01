import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { isRecord, ReplicError } from "../core/errors.js";

interface CleanupRequest { op: string; params: Record<string, unknown> }
interface Pending extends CleanupRequest { resolve(value: unknown): void; reject(error: Error): void }
const MUTATING = new Set(["move", "click", "drag", "scroll", "type", "key", "open_url"]);

/**
 * JSON-lines RPC to one long-lived helper. Lines are base64 so Persian text survives
 * Windows console code pages. Started lazily and stopped when idle.
 */
export class HelperProcess {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private idle: NodeJS.Timeout | null = null;
  private releasing: Promise<void> | null = null;

  constructor(
    private readonly launch: () => ChildProcessWithoutNullStreams,
    private readonly idleMs = 90_000,
    /** The request that undoes what killing the helper during `op` could have left pressed. */
    private readonly cleanup: (op: string, params: Record<string, unknown>) => CleanupRequest | null = () => null,
  ) {}

  get running(): boolean { return this.child !== null; }

  call(op: string, params: Record<string, unknown>, timeoutMs = 20_000, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(new ReplicError("CANCELLED", "Operation cancelled"));
    let child: ChildProcessWithoutNullStreams;
    try { child = this.child ?? this.spawn(); }
    catch (error) { return Promise.reject(error instanceof ReplicError ? error : new ReplicError("DRIVER", error instanceof Error ? error.message : "Could not start desktop helper")); }
    if (this.idle) clearTimeout(this.idle);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const settle = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.pending.delete(id);
        if (this.pending.size === 0 && this.child) {
          this.idle = setTimeout(() => this.fail(new ReplicError("CANCELLED", "Desktop helper idle")), this.idleMs);
          this.idle.unref();
        }
      };
      // A cancelled mutation may already have reached the desktop. Retire the helper, attempt
      // release-only cleanup, and make the caller inspect the desktop before any retry.
      const onAbort = (): void => this.fail(MUTATING.has(op)
        ? new ReplicError("OUTCOME_UNKNOWN", "Native desktop operation was interrupted; inspect the desktop before retrying")
        : new ReplicError("CANCELLED", "Operation cancelled"));
      const timer = setTimeout(() => this.fail(new ReplicError("TIMEOUT", `Desktop helper timed out on ${op}`)), timeoutMs);
      this.pending.set(id, {
        op, params,
        resolve: (value) => { settle(); resolve(value); },
        reject: (error) => { settle(); reject(error); },
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) { onAbort(); return; }
      try {
        child.stdin.write(Buffer.from(JSON.stringify({ ...params, id, op }), "utf8").toString("base64") + "\n");
      } catch (error) {
        this.fail(new ReplicError("DRIVER", error instanceof Error ? error.message : "Could not write to desktop helper"));
      }
    });
  }

  dispose(): void {
    const stop = (): void => this.fail(new ReplicError("CANCELLED", "Desktop helper stopped"), true);
    if (this.releasing) void this.releasing.then(stop);
    else stop();
  }

  private spawn(): ChildProcessWithoutNullStreams {
    const child = this.launch();
    this.child = child;
    const diagnosticLines: string[] = [];
    const addDiagnostic = (line: string): void => {
      const clean = line.replace(/[\\r\\0]/g, "").trim().slice(0, 400);
      if (!clean) return;
      diagnosticLines.push(clean);
      if (diagnosticLines.length > 10) diagnosticLines.shift();
    };
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.startsWith("@@R ")) this.receive(line);
      else addDiagnostic(line);
    });
    createInterface({ input: child.stderr }).on("line", addDiagnostic);
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      if (this.child === child) {
        this.fail(new ReplicError("DRIVER", `Desktop helper could not be started: ${error.message}`));
      }
    });
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      const status = `exit code ${code === null ? "unknown" : code}${signal ? `, signal ${signal}` : ""}`;
      const details = diagnosticLines.join(" | ");
      const message = `Desktop helper exited unexpectedly (${status})${details ? `: ${details}` : ""}`;
      this.fail(new ReplicError("DRIVER", message));
    });
    return child;
  }

  private receive(line: string): void {
    if (!line.startsWith("@@R ")) return;
    let data: unknown;
    try { data = JSON.parse(Buffer.from(line.slice(4), "base64").toString("utf8")); } catch { return; }
    if (!isRecord(data) || typeof data.id !== "number") return;
    const entry = this.pending.get(data.id);
    if (!entry) return;
    if (data.ok === true) entry.resolve(data.result ?? null);
    else {
      const message = typeof data.error === "string" ? data.error.slice(0, 300) : "Desktop operation failed";
      entry.reject(new ReplicError(message.startsWith("REPLIC_FAILSAFE") ? "USER_ABORT" : "DRIVER", message));
    }
  }

  private fail(error: ReplicError, closing = false): void {
    const child = this.child;
    this.child = null;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    child?.kill();
    const interrupted = [...this.pending.values()];
    for (const entry of interrupted) {
      const failure = MUTATING.has(entry.op) && error.code !== "OUTCOME_UNKNOWN" && error.code !== "USER_ABORT"
        ? new ReplicError("OUTCOME_UNKNOWN", `${error.message}; the desktop action may have partially completed. Inspect the desktop before retrying.`)
        : error;
      entry.reject(failure);
    }
    const undo = interrupted.map((entry) => this.cleanup(entry.op, entry.params)).find((request) => request !== null);
    if (undo) this.releasing = this.release(undo, closing);
  }

  private async release({ op, params }: CleanupRequest, closing: boolean): Promise<void> {
    try { await this.call(op, params, 15_000); }
    catch { /* best effort: never claim the action was undone if the OS rejected release */ }
    finally {
      this.releasing = null;
      if (closing) this.fail(new ReplicError("CANCELLED", "Desktop helper stopped"), true);
    }
  }
}
