/** Wire contract of the existing backend `/agent` WebSocket (see docs/en/BACKEND.md). */
import { isRecord } from "../core/errors.js";

export type ServerMessage =
  | { type: "pair.code"; code: string; expiresAt: number }
  | { type: "tool.execute"; id: string; name: string; args: Record<string, unknown> };

export type AgentMessage =
  | { type: "agent.status"; status: "ready" | "busy" }
  | { type: "tool.result"; id: string; ok: boolean; text: string; imageDataUrl?: string };

export const MAX_INBOUND_BYTES = 64 * 1024;

export function parseServerMessage(raw: string): ServerMessage | null {
  if (Buffer.byteLength(raw) > MAX_INBOUND_BYTES) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!isRecord(data)) return null;
  if (data.type === "pair.code") {
    const { code, expiresAt } = data;
    if (typeof code !== "string" || !/^\d{6}$/.test(code) || typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
    return { type: "pair.code", code, expiresAt };
  }
  if (data.type === "tool.execute") {
    const { id, name, args } = data;
    if (typeof id !== "string" || !id || id.length > 200 || typeof name !== "string" || !name || name.length > 64 || !isRecord(args)) return null;
    return { type: "tool.execute", id, name, args };
  }
  return null;
}
