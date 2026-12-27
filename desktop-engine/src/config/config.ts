import { ReplicError } from "../core/errors.js";
import type { LogLevel } from "../logging/logger.js";

export interface Config {
  backendUrl: string;
  agentToken: string;
  authMode: "shared-token-dev";
  screenPolicy: "ask" | "deny";
  monitor: number | null;
  autoPair: boolean;
  /** Add accessible control names and positions to screenshots sent to the model. */
  uiElements: boolean;
  approvalTimeoutMs: number;
  toolDeadlineMs: number;
  helperIdleMs: number;
  browserPath: string | null;
  logLevel: LogLevel;
  logFile: string | null;
}

function int(env: NodeJS.ProcessEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new ReplicError("CONFIG", `${key} must be an integer in ${min}..${max}`);
  return value;
}

export function normalizeBackendUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new ReplicError("CONFIG", "REPLIC_BACKEND_URL is not a valid URL"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new ReplicError("CONFIG", "Backend must use HTTPS (HTTP is allowed for localhost only)");
  if (url.username || url.password || url.search || url.hash) throw new ReplicError("CONFIG", "Backend URL must not contain credentials, query or fragment");
  return url.toString().replace(/\/$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const authMode = env.REPLIC_AUTH_MODE?.trim();
  if (authMode !== "shared-token-dev") {
    throw new ReplicError("CONFIG", "Production device authentication is not implemented by the current backend. For private development only, explicitly set REPLIC_AUTH_MODE=shared-token-dev.");
  }
  const agentToken = env.AGENT_SHARED_TOKEN?.trim() ?? "";
  if (!agentToken || agentToken.startsWith("PASTE_")) throw new ReplicError("CONFIG", "AGENT_SHARED_TOKEN is missing (private development only; never distribute this secret)");
  const screenPolicy = env.REPLIC_SCREEN_POLICY?.trim() || "ask";
  if (screenPolicy !== "ask" && screenPolicy !== "deny") throw new ReplicError("CONFIG", "REPLIC_SCREEN_POLICY must be ask or deny");
  const uiElements = env.REPLIC_UI_ELEMENTS?.trim() || "on";
  if (uiElements !== "on" && uiElements !== "off") throw new ReplicError("CONFIG", "REPLIC_UI_ELEMENTS must be on or off");
  const logLevel = (env.REPLIC_LOG_LEVEL?.trim() || "info") as LogLevel;
  if (!["debug", "info", "warn", "error"].includes(logLevel)) throw new ReplicError("CONFIG", "REPLIC_LOG_LEVEL is invalid");
  const monitor = env.REPLIC_MONITOR?.trim() ? int(env, "REPLIC_MONITOR", 0, 0, 15) : null;
  return {
    backendUrl: normalizeBackendUrl(env.REPLIC_BACKEND_URL?.trim() || "https://api-i81g.onrender.com"),
    agentToken,
    authMode: "shared-token-dev",
    screenPolicy,
    monitor,
    autoPair: env.REPLIC_AUTO_PAIR === "true",
    uiElements: uiElements === "on",
    approvalTimeoutMs: int(env, "REPLIC_APPROVAL_TIMEOUT_MS", 25_000, 3_000, 30_000),
    // The backend abandons a tool after 45s, so nothing may start executing after this.
    toolDeadlineMs: int(env, "REPLIC_TOOL_DEADLINE_MS", 38_000, 5_000, 40_000),
    helperIdleMs: int(env, "REPLIC_HELPER_IDLE_MS", 90_000, 5_000, 3_600_000),
    browserPath: env.REPLIC_BROWSER?.trim() || null,
    logLevel,
    logFile: env.REPLIC_LOG_FILE?.trim() || null,
  };
}
