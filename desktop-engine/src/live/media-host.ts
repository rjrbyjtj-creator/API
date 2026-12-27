import type { LiveCredentials, LiveToolCall, LiveToolResult } from "../providers/types.js";

export interface MediaHostHandlers {
  onMicStarted(): void;
  onOutput(kind: "start" | "stop" | "interrupted"): void;
  onFunctionCall(call: LiveToolCall): void;
  onError(message: string): void;
  onClosed(reason: string): void;
}

/** Whatever owns the microphone, speaker and WebRTC peer. A future UI renderer can implement this. */
export interface MediaHost {
  /** Resolves once the live connection is established. */
  start(credentials: LiveCredentials, handlers: MediaHostHandlers, signal: AbortSignal): Promise<void>;
  setMuted(muted: boolean): void;
  /** Cuts the current reply immediately. */
  silence(): void;
  sendFunctionResult(callId: string, name: string, result: LiveToolResult): void;
  stop(): Promise<void>;
}
