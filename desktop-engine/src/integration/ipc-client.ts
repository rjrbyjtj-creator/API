/** For the UI's privileged side (for example the Electron main process): spawns the engine and talks to it. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { isRecord, ReplicError, type ErrorCode } from "../core/errors.js";
import type { UiEvent } from "./engine-facade.js";

export interface LaunchOptions {
  /** Directory that holds `.env`. */
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** A Node 22 executable. Electron's own binary needs ELECTRON_RUN_AS_NODE=1 in `env`. */
  nodePath?: string;
}

interface Waiting { resolve(value: unknown): void; reject(error: Error): void }

export class EngineClient {
  private readonly waiting = new Map<number, Waiting>();
  private readonly listeners = new Set<(event: UiEvent) => void>();
  private readonly logListeners = new Set<(line: string) => void>();
  private nextId = 0;
  private fatal: ReplicError | null = null;
  private closing: Promise<number | null> | null = null;
  /** Resolves with the engine's exit code. */
  readonly exited: Promise<number | null>;

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => this.receive(line));
    createInterface({ input: child.stderr }).on("line", (line) => { for (const listener of this.logListeners) { try { listener(line); } catch { /* isolate UI logging callbacks */ } } });
    child.stdin.on("error", () => {});
    this.exited = new Promise((resolve) => {
      const end = (code: number | null): void => {
        this.fatal ??= new ReplicError("STATE", "The engine has exited");
        for (const entry of this.waiting.values()) entry.reject(this.fatal);
        this.waiting.clear();
        resolve(code);
      };
      child.once("close", end);
      child.once("error", () => end(null));
    });
  }

  /** Spawn the engine directly, not through a shell: the engine protects its parent's windows from the model. */
  static launch({ cwd, env = process.env, nodePath = process.execPath }: LaunchOptions = {}): EngineClient {
    const entry = fileURLToPath(new URL("../ipc-main.js", import.meta.url));
    return new EngineClient(spawn(nodePath, [entry], { ...(cwd ? { cwd } : {}), env, windowsHide: true }));
  }

  onEvent(listener: (event: UiEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onLog(listener: (line: string) => void): () => void {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }

  call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.fatal) return Promise.reject(this.fatal);
    if (this.closing) return Promise.reject(new ReplicError("STATE", "The engine is closing"));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      try {
        this.child.stdin.write(JSON.stringify({ id, method, params }) + "\n", (error) => {
          if (!error) return;
          this.waiting.delete(id);
          reject(new ReplicError("STATE", error.message));
        });
      } catch (error) {
        this.waiting.delete(id);
        reject(new ReplicError("STATE", error instanceof Error ? error.message : "Could not write to engine"));
      }
    });
  }

  /** Closing the pipe makes the engine stop, revoke all grants and exit. */
  close(): Promise<number | null> {
    if (this.closing) return this.closing;
    try { this.child.stdin.end(); } catch { /* process may already have exited */ }
    const force = setTimeout(() => this.child.kill(), 20_000);
    this.closing = this.exited.finally(() => clearTimeout(force));
    return this.closing;
  }

  private receive(line: string): void {
    let message: unknown;
    try { message = JSON.parse(line); } catch { return; }
    if (!isRecord(message)) return;
    const failure = isRecord(message.error) ? new ReplicError(message.error.code as ErrorCode, String(message.error.message)) : null;
    if (message.type === "event") for (const listener of this.listeners) { try { listener(message as unknown as UiEvent); } catch { /* isolate UI event callbacks */ } }
    else if (message.type === "fatal" && failure) this.fatal = failure;
    else if (message.type === "response" && typeof message.id === "number") {
      const entry = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.ok === true) entry?.resolve(message.result);
      else entry?.reject(failure ?? new ReplicError("STATE", "Request failed"));
    }
  }
}
