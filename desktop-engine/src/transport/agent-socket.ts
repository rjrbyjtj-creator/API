import { WebSocket } from "ws";
import { Backoff } from "./backoff.js";
import { parseServerMessage, type AgentMessage, type ServerMessage } from "./protocol.js";

export interface AgentSocketOptions {
  url: string;
  token: string;
  backoff?: Backoff;
  heartbeatMs?: number;
  onOpen(): void;
  onClose(code: number, reason: string, willReconnect: boolean): void;
  onMessage(message: ServerMessage): void;
  onInvalidMessage?(): void;
}

/** Close code the backend uses when a newer agent replaces this one. */
const REPLACED = 4001;

export class AgentSocket {
  private socket: WebSocket | null = null;
  private retry: NodeJS.Timeout | null = null;
  private stable: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private stopped = true;
  private readonly backoff: Backoff;

  constructor(private readonly options: AgentSocketOptions) { this.backoff = options.backoff ?? new Backoff(); }

  get connected(): boolean { return this.socket?.readyState === WebSocket.OPEN; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.backoff.reset();
    this.open();
  }

  /** Drop the connection and reconnect: the backend issues a pairing code per connection. */
  restart(): void { this.stop(); this.start(); }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.removeAllListeners();
    socket.on("error", () => {});
    if (socket.readyState === WebSocket.OPEN) {
      socket.close(1000, "shutdown");
      setTimeout(() => socket.terminate(), 1000).unref();
    } else socket.terminate();
  }

  send(message: AgentMessage): boolean {
    if (!this.connected) return false;
    this.socket!.send(JSON.stringify(message));
    return true;
  }

  private clearTimers(): void {
    if (this.retry) clearTimeout(this.retry);
    if (this.stable) clearTimeout(this.stable);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.retry = this.stable = this.heartbeat = null;
  }

  private open(): void {
    const socket = new WebSocket(this.options.url, {
      headers: { Authorization: `Bearer ${this.options.token}` },
      handshakeTimeout: 60_000, // free Render instances can take a long time to wake
      maxPayload: 256 * 1024,
    });
    this.socket = socket;
    let alive = true;
    let rejected = 0;
    socket.on("open", () => {
      // Reset the backoff only after the link survives, to avoid a hot reconnect loop.
      this.stable = setTimeout(() => this.backoff.reset(), 10_000);
      this.heartbeat = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, this.options.heartbeatMs ?? 30_000);
      this.options.onOpen();
    });
    socket.on("pong", () => { alive = true; });
    socket.on("message", (raw) => {
      const message = parseServerMessage(raw.toString());
      if (message) this.options.onMessage(message);
      else this.options.onInvalidMessage?.();
    });
    socket.on("unexpected-response", (request, response) => {
      rejected = response.statusCode ?? 0;
      request.destroy();
      socket.terminate();
    });
    socket.on("error", () => { /* always followed by close */ });
    socket.on("close", (code, reasonBuffer) => {
      this.clearTimers();
      this.socket = null;
      if (this.stopped) return;
      let reason = reasonBuffer.toString() || "connection lost";
      let delay: number | null = null;
      if (rejected === 401 || rejected === 403) reason = "agent token rejected";
      else if (code === REPLACED) reason = "another agent connected with the same token";
      else if ((delay = this.backoff.next()) === null) reason = "reconnect attempts exhausted";
      if (delay === null) this.stopped = true;
      else this.retry = setTimeout(() => this.open(), delay);
      this.options.onClose(code, reason, delay !== null);
    });
  }
}
