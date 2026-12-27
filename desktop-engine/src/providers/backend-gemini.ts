import type { BackendClient } from "../backend/backend-client.js";
import { isRecord, ReplicError } from "../core/errors.js";
import type { AIProvider, ChatMessage, LiveCredentials, LiveToolCall, LiveToolResult } from "./types.js";

/** Gemini through the existing backend. No model API key ever reaches the desktop. */
export class BackendGeminiProvider implements AIProvider {
  readonly id = "gemini-backend";
  constructor(private readonly client: BackendClient) {}

  async chat(messages: ChatMessage[], signal?: AbortSignal): Promise<ChatMessage> {
    if (messages.length < 1 || messages.length > 40 || messages.some((m) => !["user", "assistant"].includes(m.role) || typeof m.content !== "string" || m.content.length > 12_000))
      throw new ReplicError("INVALID_INPUT", "Chat needs 1..40 messages of at most 12000 characters");
    const data = await this.client.request("POST", "/api/chat", { body: { messages }, timeoutMs: 600_000, signal });
    if (!isRecord(data.message) || typeof data.message.content !== "string") throw new ReplicError("PROTOCOL", "Malformed chat response");
    return { role: "assistant", content: data.message.content };
  }

  async createLiveSession(signal?: AbortSignal): Promise<LiveCredentials> {
    const d = await this.client.request("POST", "/api/live/session", { body: {}, timeoutMs: 60_000, signal });
    if (typeof d.interactionId !== "string" || typeof d.authToken !== "string" || d.transport !== "webrtc") throw new ReplicError("PROTOCOL", "Malformed live session response");
    const rawExpiry = d.expiresAt;
    const parsedExpiry = typeof rawExpiry === "number"
      ? (rawExpiry < 10_000_000_000 ? rawExpiry * 1000 : rawExpiry)
      : typeof rawExpiry === "string" ? Date.parse(rawExpiry) : Number.NaN;
    return {
      provider: this.id, transport: "webrtc", interactionId: d.interactionId, authToken: d.authToken,
      model: typeof d.model === "string" ? d.model : "unknown", language: typeof d.language === "string" ? d.language : "fa-IR",
      expiresAt: Number.isFinite(parsedExpiry) && parsedExpiry > Date.now() ? parsedExpiry : null,
    };
  }

  async executeLiveTool(call: LiveToolCall, signal?: AbortSignal): Promise<LiveToolResult> {
    const d = await this.client.request("POST", "/api/live/tool", { body: call, timeoutMs: 50_000, signal });
    return {
      ok: d.ok === true,
      text: typeof d.text === "string" ? d.text : "",
      ...(typeof d.imageDataUrl === "string" ? { imageDataUrl: d.imageDataUrl } : {}),
    };
  }
}
