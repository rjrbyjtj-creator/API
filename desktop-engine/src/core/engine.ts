import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { AudioInputManager, AudioOutputManager } from "../audio/audio-manager.js";
import { BackendClient } from "../backend/backend-client.js";
import type { DesktopDriver } from "../computer/types.js";
import { createWindowsHelper, WindowsDriver } from "../computer/windows-driver.js";
import type { Config } from "../config/config.js";
import { EventBus } from "../events/event-bus.js";
import { EdgeMediaHost, launchAppWindow } from "../live/edge-media-host.js";
import { LiveEngine } from "../live/live-engine.js";
import type { MediaHost } from "../live/media-host.js";
import { Logger } from "../logging/logger.js";
import { DialogApprover } from "../permissions/dialog-approver.js";
import { PermissionManager, type Approver } from "../permissions/permission-manager.js";
import { BackendGeminiProvider } from "../providers/backend-gemini.js";
import type { AIProvider, ChatMessage } from "../providers/types.js";
import { ScreenEngine, type Region, type Capture } from "../screen/screen-engine.js";
import { SessionManager } from "../session/session-manager.js";
import { ToolDispatcher } from "../tools/dispatcher.js";
import { ToolRegistry } from "../tools/registry.js";
import { AgentSocket } from "../transport/agent-socket.js";
import type { Backoff } from "../transport/backoff.js";
import type { ServerMessage } from "../transport/protocol.js";
import { ReplicError, toReplicError } from "./errors.js";

export const VERSION = "0.2.0";

export interface EngineDeps {
  driver?: DesktopDriver;
  approver?: Approver | null;
  provider?: AIProvider;
  createMediaHost?: () => MediaHost;
  fetchImpl?: typeof fetch;
  logger?: Logger;
  backoff?: Backoff;
}

/** Composition root and the only public control surface. A UI talks to this and to `events`. */
export class ReplicEngine {
  readonly events: EventBus;
  readonly permissions: PermissionManager;
  readonly screen: ScreenEngine;
  private readonly live: LiveEngine;
  private readonly input: AudioInputManager;
  private readonly output: AudioOutputManager;
  private readonly session: SessionManager;
  private readonly client: BackendClient;
  private readonly provider: AIProvider;
  private readonly driver: DesktopDriver;
  private readonly dispatcher: ToolDispatcher;
  private readonly registry: ToolRegistry;
  private readonly socket: AgentSocket;
  private readonly logger: Logger;
  private readonly ownProcesses = new Set<number>();
  private pairing: { code: string; expiresAt: number } | null = null;
  private chatting: AbortController | null = null;
  private screenCapture: AbortController | null = null;
  private running = false;

  constructor(private readonly config: Config, deps: EngineDeps = {}) {
    this.logger = deps.logger ?? new Logger(config.logLevel, config.logFile ?? undefined);
    this.logger.redactor.register(config.agentToken);
    this.events = new EventBus((error) => this.logger.error("event listener failed", { error }));
    this.session = new SessionManager({
      onCreated: (expiresAt, token) => { this.logger.redactor.register(token); this.events.emit("SESSION_CREATED", { expiresAt }); },
      onExpired: (reason) => { this.permissions.revokeAll(); this.events.emit("SESSION_EXPIRED", { reason }); },
    });
    this.client = new BackendClient(config.backendUrl, this.session, deps.fetchImpl);
    this.provider = deps.provider ?? new BackendGeminiProvider(this.client);
    this.driver = deps.driver ?? new WindowsDriver(createWindowsHelper(config.helperIdleMs));
    const approver = deps.approver === undefined ? new DialogApprover(this.driver) : deps.approver;
    this.permissions = new PermissionManager(config.screenPolicy, approver);
    this.screen = new ScreenEngine(this.driver, this.events, () =>
      this.live.state === "idle" ? { maxDim: 1600, quality: 75, maxBytes: 1_500_000 } : { maxDim: 1280, quality: 60, maxBytes: 180_000 });
    this.screen.selectMonitor(config.monitor);
    this.screen.controlLimit = config.uiElements ? 80 : 0;
    this.registry = new ToolRegistry();
    this.dispatcher = new ToolDispatcher({
      registry: this.registry, driver: this.driver, screen: this.screen, permissions: this.permissions, events: this.events, logger: this.logger,
      approvalTimeoutMs: config.approvalTimeoutMs, deadlineMs: config.toolDeadlineMs, ownProcesses: this.ownProcesses,
    });
    this.input = new AudioInputManager(this.events);
    this.output = new AudioOutputManager(this.events);
    this.live = new LiveEngine({
      provider: this.provider, events: this.events, input: this.input, output: this.output, logger: this.logger,
      createHost: deps.createMediaHost ?? (() => new EdgeMediaHost(launchAppWindow(config.browserPath))),
      isToolAllowed: (name) => this.registry.get(name) !== undefined,
      // A dialog must not outlive the call that asked for it. A running chat keeps its own operations.
      onEnded: () => { if (!this.chatting) this.dispatcher.cancelAll(); },
    });
    this.socket = new AgentSocket({
      url: config.backendUrl.replace(/^http/, "ws") + "/agent",
      token: config.agentToken,
      ...(deps.backoff ? { backoff: deps.backoff } : {}),
      onOpen: () => {
        this.socket.send({ type: "agent.status", status: "ready" });
        this.events.emit("BACKEND_CONNECTED", { url: config.backendUrl });
      },
      onClose: (closeCode, reason, willReconnect) => {
        this.pairing = null;
        this.dispatcher.cancelAll();
        this.permissions.revokeAll();
        this.events.emit("BACKEND_DISCONNECTED", { closeCode, reason, willReconnect });
        if (!willReconnect) this.report("BACKEND", reason);
      },
      onMessage: (message) => void this.receive(message).catch((error: unknown) => this.report("PROTOCOL", toReplicError(error).message)),
      onInvalidMessage: () => this.report("PROTOCOL", "Ignored an invalid message from the backend"),
    });
  }

  /** Marks a UI process: the model may see its windows but never click or type into them. Cannot be undone. */
  protectProcess(pid: number): void { if (Number.isInteger(pid) && pid > 4) this.ownProcesses.add(pid); }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.events.emit("ENGINE_STARTED", { version: VERSION });
    this.socket.start();
  }

  async stop(reason = "shutdown"): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.chatting?.abort();
    this.screenCapture?.abort();
    this.permissions.revokeAll();
    this.dispatcher.cancelAll();
    await this.live.stop(reason);
    this.socket.stop();
    this.session.clear();
    await Promise.race([this.dispatcher.idle(), delay(3_000, undefined, { ref: false })]);
    this.driver.dispose();
    this.events.emit("ENGINE_STOPPED", { reason });
  }

  cancelTools(): void { this.dispatcher.cancelAll(); }

  listTools() { return this.registry.list().map((tool) => ({ ...tool, enabled: this.registry.isEnabled(tool.name) })); }
  setToolEnabled(name: string, enabled: boolean): boolean { return this.registry.setEnabled(name, enabled); }

  async backendStatus(): Promise<{ connected: boolean; ready: boolean }> {
    if (!this.session.token()) return { connected: false, ready: false };
    return this.client.status();
  }

  /** UI screen capture goes through the same local permission gate as model-requested capture. */
  async captureScreen(region?: Region): Promise<Capture> {
    if (this.screenCapture) throw new ReplicError("BUSY", "A screen capture request is already pending");
    const controller = new AbortController();
    this.screenCapture = controller;
    const requestId = `ui-screen-${randomUUID()}`;
    try {
      const decision = await this.permissions.authorize(
        { requestId, tool: "ui.screen.capture", level: "READ_ONLY", screen: true, summary: "اجازهٔ مشاهده و ارسال تصویر صفحه‌نمایش به REPLIC" },
        this.config.approvalTimeoutMs, controller.signal,
        () => this.events.emit("TOOL_APPROVAL_REQUIRED", { requestId, tool: "ui.screen.capture", level: "READ_ONLY", summary: "اجازهٔ مشاهده و ارسال تصویر صفحه‌نمایش به REPLIC" }),
      );
      if (!decision.allowed) throw new ReplicError(controller.signal.aborted ? "CANCELLED" : "DENIED", `Screen capture denied: ${decision.reason}`);
      return await this.screen.capture(region, controller.signal);
    } finally {
      if (this.screenCapture === controller) this.screenCapture = null;
    }
  }

  async emergencyStop(): Promise<void> {
    this.chatting?.abort();
    this.screenCapture?.abort();
    this.permissions.revokeAll();
    this.dispatcher.cancelAll();
    await this.live.stop("emergency stop");
  }

  async pair(code: string): Promise<void> { await this.client.pair(code.trim()); this.pairing = null; }
  requestPairingCode(): void {
    if (this.pairing && this.pairing.expiresAt > Date.now()) this.events.emit("PAIRING_REQUIRED", { pairingCode: this.pairing.code, expiresAt: this.pairing.expiresAt });
    else this.socket.restart();
  }

  async chat(messages: ChatMessage[]): Promise<ChatMessage> {
    if (this.chatting) throw new ReplicError("BUSY", "A chat request is already running");
    this.chatting = new AbortController();
    this.dispatcher.newTurn();
    try { return await this.provider.chat(messages, this.chatting.signal); }
    finally { this.chatting = null; }
  }

  cancelChat(): boolean {
    if (!this.chatting) return false;
    this.chatting.abort();
    this.dispatcher.cancelAll();
    return true;
  }

  startLive(): Promise<void> {
    if (!this.running) return Promise.reject(new ReplicError("STATE", "Engine is not running"));
    return this.live.start();
  }
  stopLive(): Promise<void> { return this.live.stop("user"); }
  setMicrophoneMuted(muted: boolean): void { this.live.setMuted(muted); }
  silenceOutput(): void { this.live.silence(); }

  status(): { backend: boolean; paired: boolean; live: string; microphone: boolean; pendingTools: number; screenGranted: boolean; mouseGranted: boolean; rssMb: number } {
    return {
      backend: this.socket.connected,
      paired: this.session.token() !== null,
      live: this.live.state,
      microphone: this.input.isActive && !this.input.muted,
      pendingTools: this.dispatcher.pending,
      screenGranted: this.permissions.screenGranted(),
      mouseGranted: this.permissions.standardGranted(),
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
    };
  }

  private report(errorCode: string, message: string): void {
    this.logger.error(message, { errorCode });
    this.events.emit("ENGINE_ERROR", { errorCode, message });
  }

  private async receive(message: ServerMessage): Promise<void> {
    if (message.type === "pair.code") {
      this.pairing = { code: message.code, expiresAt: message.expiresAt };
      if (this.config.autoPair && this.session.token() === null) await this.pair(message.code);
      else this.events.emit("PAIRING_REQUIRED", { pairingCode: message.code, expiresAt: message.expiresAt });
      return;
    }
    this.socket.send({ type: "agent.status", status: "busy" });
    const outcome = await this.dispatcher.dispatch(message);
    this.socket.send({ type: "tool.result", id: message.id, ...outcome, text: outcome.text.slice(0, 8000) });
    if (this.dispatcher.pending === 0) this.socket.send({ type: "agent.status", status: "ready" });
  }
}
