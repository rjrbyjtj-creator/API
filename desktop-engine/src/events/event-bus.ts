/** Typed, validated, in-process event bus. This is the only contract a future UI observes. */
export interface EventPayloads {
  ENGINE_STARTED: { version: string };
  ENGINE_STOPPED: { reason: string };
  BACKEND_CONNECTED: { url: string };
  BACKEND_DISCONNECTED: { closeCode: number; reason: string; willReconnect: boolean };
  SESSION_CREATED: { expiresAt: number };
  SESSION_EXPIRED: { reason: string };
  PAIRING_REQUIRED: { pairingCode: string; expiresAt: number };
  LIVE_STARTED: { model: string };
  LIVE_STOPPED: { reason: string };
  AUDIO_INPUT_STARTED: { muted: boolean };
  AUDIO_INPUT_STOPPED: { reason: string };
  AUDIO_OUTPUT_STARTED: { source: string };
  AUDIO_OUTPUT_STOPPED: { interrupted: boolean };
  SCREEN_CAPTURE_REQUESTED: { monitor: number };
  SCREEN_CAPTURE_COMPLETED: { width: number; height: number; bytes: number };
  /** Physical desktop coordinates for a native overlay cursor; never contains typed text or window titles. */
  DESKTOP_POINTER: { phase: string; action: string; x: number; y: number; x2: number; y2: number; hasEnd: boolean };
  TOOL_REQUESTED: { requestId: string; tool: string };
  TOOL_APPROVAL_REQUIRED: { requestId: string; tool: string; level: string; summary: string };
  TOOL_EXECUTED: { requestId: string; tool: string; durationMs: number };
  TOOL_FAILED: { requestId: string; tool: string; errorCode: string; message: string };
  ENGINE_ERROR: { errorCode: string; message: string };
}
export type EventName = keyof EventPayloads;

type Kind<T> = T extends string ? "string" : T extends number ? "number" : "boolean";
const SPEC: { [E in EventName]: { [F in keyof EventPayloads[E]]: Kind<EventPayloads[E][F]> } } = {
  ENGINE_STARTED: { version: "string" },
  ENGINE_STOPPED: { reason: "string" },
  BACKEND_CONNECTED: { url: "string" },
  BACKEND_DISCONNECTED: { closeCode: "number", reason: "string", willReconnect: "boolean" },
  SESSION_CREATED: { expiresAt: "number" },
  SESSION_EXPIRED: { reason: "string" },
  PAIRING_REQUIRED: { pairingCode: "string", expiresAt: "number" },
  LIVE_STARTED: { model: "string" },
  LIVE_STOPPED: { reason: "string" },
  AUDIO_INPUT_STARTED: { muted: "boolean" },
  AUDIO_INPUT_STOPPED: { reason: "string" },
  AUDIO_OUTPUT_STARTED: { source: "string" },
  AUDIO_OUTPUT_STOPPED: { interrupted: "boolean" },
  SCREEN_CAPTURE_REQUESTED: { monitor: "number" },
  SCREEN_CAPTURE_COMPLETED: { width: "number", height: "number", bytes: "number" },
  DESKTOP_POINTER: { phase: "string", action: "string", x: "number", y: "number", x2: "number", y2: "number", hasEnd: "boolean" },
  TOOL_REQUESTED: { requestId: "string", tool: "string" },
  TOOL_APPROVAL_REQUIRED: { requestId: "string", tool: "string", level: "string", summary: "string" },
  TOOL_EXECUTED: { requestId: "string", tool: "string", durationMs: "number" },
  TOOL_FAILED: { requestId: "string", tool: "string", errorCode: "string", message: "string" },
  ENGINE_ERROR: { errorCode: "string", message: "string" },
};

export type EngineEvent = { [E in EventName]: { type: E; seq: number; at: number; payload: Readonly<EventPayloads[E]> } }[EventName];

export function validatePayload(type: string, payload: unknown): boolean {
  if (!Object.hasOwn(SPEC, type) || typeof payload !== "object" || payload === null) return false;
  const spec = SPEC[type as EventName] as Record<string, string>;
  const data = payload as Record<string, unknown>;
  return Object.keys(data).length === Object.keys(spec).length && Object.entries(spec).every(([k, kind]) => typeof data[k] === kind);
}

export class EventBus {
  private seq = 0;
  private readonly listeners = new Set<(event: EngineEvent) => void>();
  constructor(private readonly onListenerError: (error: unknown) => void = () => {}) {}

  emit<E extends EventName>(type: E, payload: EventPayloads[E]): void {
    if (!validatePayload(type, payload)) throw new TypeError(`Invalid payload for event ${type}`);
    const event = Object.freeze({ type, seq: ++this.seq, at: Date.now(), payload: Object.freeze({ ...payload }) }) as unknown as EngineEvent;
    for (const listener of this.listeners) {
      // A faulty UI listener must never break the engine.
      try { listener(event); } catch (error) { this.onListenerError(error); }
    }
  }
  subscribe(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  on<E extends EventName>(type: E, listener: (payload: Readonly<EventPayloads[E]>) => void): () => void {
    return this.subscribe((event) => { if (event.type === type) listener(event.payload as Readonly<EventPayloads[E]>); });
  }
  clear(): void { this.listeners.clear(); }
}
