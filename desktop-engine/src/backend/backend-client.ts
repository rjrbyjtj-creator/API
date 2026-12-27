import { randomUUID } from "node:crypto";
import { isRecord, ReplicError, type ErrorCode } from "../core/errors.js";
import type { SessionManager } from "../session/session-manager.js";

interface RequestOptions { body?: unknown; auth?: boolean; timeoutMs?: number; signal?: AbortSignal | undefined }

export class BackendClient {
  constructor(private readonly baseUrl: string, private readonly session: SessionManager, private readonly fetchImpl: typeof fetch = fetch) {}

  /** POSTs are never retried: a retry could run a desktop action or a chat turn twice. */
  async request(method: "GET" | "POST", path: string, options: RequestOptions = {}): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { Accept: "application/json", "X-Request-ID": randomUUID() };
    const auth = options.auth ?? true;
    if (auth) {
      const token = this.session.token();
      if (!token) throw new ReplicError("UNAUTHORIZED", "Not paired. Pair with the six-digit code first.");
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 30_000);
    let response: Response;
    let payload: unknown;
    try {
      response = await this.fetchImpl(this.baseUrl + path, {
        method, headers, redirect: "error",
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      payload = await response.json().catch(() => null);
    } catch (error) {
      if (options.signal?.aborted) throw new ReplicError("CANCELLED", "Request cancelled");
      if (timeout.aborted) throw new ReplicError("TIMEOUT", `Backend did not answer ${path} in time`);
      throw new ReplicError("BACKEND", `Cannot reach backend: ${error instanceof Error ? error.message : "network error"}`);
    }
    if (!response.ok) {
      const message = isRecord(payload) && typeof payload.error === "string" ? payload.error.slice(0, 300) : `HTTP ${response.status}`;
      const code: ErrorCode = response.status === 401 ? "UNAUTHORIZED" : response.status === 429 ? "RATE_LIMITED" : "BACKEND";
      if (response.status === 401 && auth) this.session.invalidate("backend rejected the session");
      throw new ReplicError(code, message);
    }
    if (!isRecord(payload)) throw new ReplicError("PROTOCOL", `Malformed response from ${path}`);
    return payload;
  }

  async health(): Promise<Record<string, unknown>> { return this.request("GET", "/health", { auth: false, timeoutMs: 60_000 }); }

  async pair(code: string): Promise<void> {
    if (!/^\d{6}$/.test(code)) throw new ReplicError("INVALID_INPUT", "Pairing code must be six digits");
    const data = await this.request("POST", "/api/pair", { auth: false, body: { code }, timeoutMs: 60_000 });
    if (typeof data.token !== "string" || typeof data.expiresIn !== "number" || !(data.expiresIn > 0)) throw new ReplicError("PROTOCOL", "Malformed pairing response");
    this.session.set(data.token, data.expiresIn);
  }

  async status(): Promise<{ connected: boolean; ready: boolean }> {
    const data = await this.request("GET", "/api/status");
    return { connected: data.connected === true, ready: data.ready === true };
  }
}
