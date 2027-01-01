/** UI surface for REPLIC. It deliberately exposes no approval method: approvals stay native. */
import { VERSION, type ReplicEngine } from "../core/engine.js";
import { ReplicError, toReplicError } from "../core/errors.js";
import type { EngineEvent, EventName } from "../events/event-bus.js";
import type { ChatMessage } from "../providers/types.js";
import type { Region } from "../screen/screen-engine.js";

export const REPLIC_PROTOCOL_VERSION = 1 as const;
export interface UiEvent { name: EventName; seq: number; at: number; data: Record<string, unknown> }
export type UiStatus = ReturnType<ReplicEngine["status"]> & { version: string };

export type EngineCommand =
  | { type: "engine.start" }
  | { type: "engine.stop" }
  | { type: "engine.emergency_stop" }
  | { type: "engine.status" }
  | { type: "backend.status" }
  | { type: "pairing.request" }
  | { type: "pairing.submit"; code: string }
  | { type: "chat.send"; messages: ChatMessage[] }
  | { type: "live.start" }
  | { type: "live.stop" }
  | { type: "live.mute" }
  | { type: "live.unmute" }
  | { type: "live.silence" }
  | { type: "screen.capture"; region?: Region }
  | { type: "permissions.grant_screen"; minutes: number }
  | { type: "permissions.grant_standard"; minutes: number }
  | { type: "permissions.revoke_all" }
  | { type: "tools.cancel" }
  | { type: "tools.list" }
  | { type: "tools.set_enabled"; name: string; enabled: boolean };

export interface EngineCommandEnvelope { protocolVersion: number; requestId: string; command: EngineCommand }
export type EngineCommandResponse =
  | { protocolVersion: 1; requestId: string; ok: true; result: unknown }
  | { protocolVersion: 1; requestId: string; ok: false; error: { code: string; message: string } };

const HISTORY = 20;

export class EngineFacade {
  private history: ChatMessage[] = [];
  private conversation = 0;

  constructor(private readonly engine: ReplicEngine) {}

  subscribe(listener: (event: UiEvent) => void): () => void {
    return this.engine.events.subscribe((event: EngineEvent) => {
      const data: Record<string, unknown> = { ...event.payload };
      // Typed text and window names stay in the native approval dialog, not in UI event payloads.
      delete data.summary;
      listener({ name: event.type, seq: event.seq, at: event.at, data });
    });
  }

  start(): void { this.engine.start(); }
  stop(): Promise<void> { return this.engine.stop("ui closed"); }
  status(): UiStatus { return { ...this.engine.status(), version: VERSION }; }
  backendStatus(): Promise<{ connected: boolean; ready: boolean }> { return this.engine.backendStatus(); }
  pair(code: string): Promise<void> { return this.engine.pair(code); }
  requestPairingCode(): void { this.engine.requestPairingCode(); }

  async chat(text: string): Promise<string> {
    const conversation = this.conversation;
    const messages: ChatMessage[] = [...this.history, { role: "user" as const, content: text }].slice(-HISTORY);
    const reply = await this.engine.chat(messages);
    if (conversation === this.conversation) this.history = [...messages, reply];
    return reply.content;
  }
  resetChat(): void { this.history = []; this.conversation++; }
  cancelChat(): boolean { return this.engine.cancelChat(); }
  cancelTools(): void { this.engine.cancelTools(); }
  listTools() { return this.engine.listTools(); }
  setToolEnabled(name: string, enabled: boolean): boolean { return this.engine.setToolEnabled(name, enabled); }
  captureScreen(region?: Region) { return this.engine.captureScreen(region); }

  startLive(): Promise<void> { return this.engine.startLive(); }
  stopLive(): Promise<void> { return this.engine.stopLive(); }
  setMuted(muted: boolean): void { this.engine.setMicrophoneMuted(muted); }
  silence(): void { this.engine.silenceOutput(); }
  grantScreen(minutes: number): void { this.engine.permissions.grantScreen(minutes * 60_000); }
  grantMouse(minutes: number): void { this.engine.permissions.grantStandard(minutes * 60_000); }
  revokeScreen(): void { this.engine.permissions.revokeScreen(); }
  revokeMouse(): void { this.engine.permissions.revokeStandard(); }
  revoke(): void { this.engine.permissions.revokeAll(); }
  monitors(): ReturnType<ReplicEngine["screen"]["monitors"]> { return this.engine.screen.monitors(); }
  selectMonitor(index: number | null): void { this.engine.screen.selectMonitor(index); }
  panic(): Promise<void> { return this.engine.emergencyStop(); }

  /** Backwards-compatible transport-neutral command API from the first 0.2.0 checkpoint. */
  async dispatch(envelope: EngineCommandEnvelope): Promise<EngineCommandResponse> {
    const requestId = typeof envelope?.requestId === "string" ? envelope.requestId : "";
    try {
      if (envelope?.protocolVersion !== REPLIC_PROTOCOL_VERSION) throw new ReplicError("PROTOCOL", "Unsupported REPLIC protocol version");
      if (!/^[A-Za-z0-9._:-]{1,100}$/.test(requestId)) throw new ReplicError("INVALID_INPUT", "Invalid requestId");
      const command = envelope.command;
      if (!command || typeof command !== "object" || typeof command.type !== "string") throw new ReplicError("INVALID_INPUT", "Missing engine command");
      let result: unknown = null;
      switch (command.type) {
        case "engine.start": this.engine.start(); break;
        case "engine.stop": await this.engine.stop("ui request"); break;
        case "engine.emergency_stop": await this.engine.emergencyStop(); break;
        case "engine.status": result = this.engine.status(); break;
        case "backend.status": result = await this.engine.backendStatus(); break;
        case "pairing.request": this.engine.requestPairingCode(); break;
        case "pairing.submit":
          if (typeof command.code !== "string" || !/^\d{6}$/.test(command.code)) throw new ReplicError("INVALID_INPUT", "Pairing code must contain six digits");
          await this.engine.pair(command.code);
          break;
        case "chat.send":
          if (!Array.isArray(command.messages) || command.messages.length < 1 || command.messages.length > 40 || command.messages.some((m) => !m || typeof m !== "object" || !["user", "assistant"].includes(m.role) || typeof m.content !== "string" || m.content.length > 12_000)) throw new ReplicError("INVALID_INPUT", "Chat messages are invalid");
          result = await this.engine.chat(command.messages);
          break;
        case "live.start": await this.engine.startLive(); break;
        case "live.stop": await this.engine.stopLive(); break;
        case "live.mute": this.engine.setMicrophoneMuted(true); break;
        case "live.unmute": this.engine.setMicrophoneMuted(false); break;
        case "live.silence": this.engine.silenceOutput(); break;
        case "screen.capture": result = await this.engine.captureScreen(command.region); break;
        case "permissions.grant_screen": this.engine.permissions.grantScreen(this.minutes(command.minutes)); break;
        case "permissions.grant_standard": this.engine.permissions.grantStandard(this.minutes(command.minutes)); break;
        case "permissions.revoke_all": this.engine.permissions.revokeAll(); break;
        case "tools.cancel": this.engine.cancelTools(); break;
        case "tools.list": result = this.engine.listTools(); break;
        case "tools.set_enabled":
          if (typeof command.name !== "string" || command.name.length > 64 || typeof command.enabled !== "boolean") throw new ReplicError("INVALID_INPUT", "Tool settings are invalid");
          result = this.engine.setToolEnabled(command.name, command.enabled);
          break;
        default: throw new ReplicError("INVALID_INPUT", "Unknown engine command");
      }
      return { protocolVersion: REPLIC_PROTOCOL_VERSION, requestId, ok: true, result };
    } catch (error) {
      const failure = toReplicError(error, "INVALID_INPUT");
      return { protocolVersion: REPLIC_PROTOCOL_VERSION, requestId, ok: false, error: { code: failure.code, message: failure.message } };
    }
  }

  private minutes(value: number): number {
    if (!Number.isFinite(value) || value < 1 || value > 30) throw new ReplicError("INVALID_INPUT", "Permission duration must be 1..30 minutes");
    return value * 60_000;
  }
}
