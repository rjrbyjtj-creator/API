/** Provider-neutral contracts. The core depends on these, never on a vendor SDK. */
export interface ChatMessage { role: "user" | "assistant"; content: string }

export interface LiveCredentials {
  provider: string;
  transport: "webrtc";
  interactionId: string;
  authToken: string;
  model: string;
  language: string;
  /** Unix epoch milliseconds; null means the backend did not provide an expiry. */
  expiresAt?: number | null;
}

export interface LiveToolCall { id: string; name: string; args: Record<string, unknown> }
export interface LiveToolResult { ok: boolean; text: string; imageDataUrl?: string }

export interface AIProvider {
  readonly id: string;
  chat(messages: ChatMessage[], signal?: AbortSignal): Promise<ChatMessage>;
  createLiveSession(signal?: AbortSignal): Promise<LiveCredentials>;
  executeLiveTool(call: LiveToolCall, signal?: AbortSignal): Promise<LiveToolResult>;
}
