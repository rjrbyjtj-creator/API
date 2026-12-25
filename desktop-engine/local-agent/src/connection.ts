import { WebSocket, type RawData } from "ws";
import { DesktopController } from "./desktop-controller.js";
import { parseToolRequest } from "./validation.js";
import type { AgentMessage } from "./protocol.js";

interface AgentConfig {
  backendUrl: string;
  sharedToken: string;
  connectTimeoutMs: number;
}

const MAX_INBOUND_BYTES = 128 * 1024;
const MAX_RECONNECT_MS = 30_000;

function websocketUrl(base: string): string {
  const url = new URL(base);
  if (url.protocol === "https:") url.protocol = "wss:";
  else if (url.protocol === "http:") {
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("Plain HTTP is allowed only for localhost development.");
    url.protocol = "ws:";
  }
  if (url.protocol !== "wss:" && url.protocol !== "ws:") throw new Error("BACKEND_URL must use HTTPS (or localhost HTTP for development).");
  url.pathname = "/agent";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export class AgentConnection {
  private socket: WebSocket | undefined;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private heartbeat: NodeJS.Timeout | undefined;
  private attempt = 0;
  private busy = false;

  constructor(private readonly config: AgentConfig, private readonly controller = new DesktopController()) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.socket?.close(1000, "Agent stopped by user.");
  }

  private connect(): void {
    if (this.stopped) return;
    const url = websocketUrl(this.config.backendUrl);
    const ws = new WebSocket(url, {
      headers: { Authorization: `Bearer ${this.config.sharedToken}` },
      handshakeTimeout: this.config.connectTimeoutMs,
      maxPayload: MAX_INBOUND_BYTES,
      perMessageDeflate: false,
    });
    this.socket = ws;

    ws.on("open", () => {
      this.attempt = 0;
      console.log("\nMadar Local Agent connected securely to the API.");
      this.send({ type: "agent.status", status: "ready" });
      this.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.ping();
      }, 25_000);
    });

    ws.on("message", (data: RawData) => {
      void this.handleMessage(ws, data);
    });

    ws.on("close", (code) => {
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = undefined;
      if (this.socket === ws) this.socket = undefined;
      if (!this.stopped) {
        console.warn(`API connection closed (${code}). Reconnecting...`);
        this.scheduleReconnect();
      }
    });

    ws.on("error", (error) => {
      console.error(`API connection error: ${error.message}`);
    });
  }

  private async handleMessage(ws: WebSocket, data: RawData): Promise<void> {
    if (ws !== this.socket || ws.readyState !== WebSocket.OPEN) return;
    const raw = Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
    if (raw.byteLength > MAX_INBOUND_BYTES) {
      ws.close(1009, "Message too large.");
      return;
    }

    let message: unknown;
    try { message = JSON.parse(raw.toString("utf8")); }
    catch { console.warn("Ignored malformed API message."); return; }

    if (!message || typeof message !== "object" || Array.isArray(message)) return;
    const envelope = message as Record<string, unknown>;
    if (envelope.type === "pair.code") {
      if (typeof envelope.code !== "string" || !/^\d{6}$/.test(envelope.code) || typeof envelope.expiresAt !== "number") return;
      console.log(`\nPairing code: ${envelope.code}`);
      console.log("This code expires in about three minutes. Enter it only in your Madar desktop app.\n");
      return;
    }
    if (envelope.type !== "tool.execute") return;

    let request: ReturnType<typeof parseToolRequest>;
    try { request = parseToolRequest(message); }
    catch (error) {
      const id = typeof envelope.id === "string" ? envelope.id.slice(0, 128) : "invalid-request";
      this.send({ type: "tool.result", id, ok: false, text: error instanceof Error ? error.message : "Invalid tool request." }, ws);
      return;
    }

    if (this.busy) {
      this.send({ type: "tool.result", id: request.id, ok: false, text: "Local agent is busy. Retry after the current action finishes." }, ws);
      return;
    }

    this.busy = true;
    this.send({ type: "agent.status", status: "busy" }, ws);
    try {
      const result = await this.controller.execute(request.name, request.args);
      const reply: AgentMessage = {
        type: "tool.result", id: request.id, ok: true, text: result.text,
        ...(result.imageDataUrl ? { imageDataUrl: result.imageDataUrl } : {}),
      };
      this.send(reply, ws);
    } catch (error) {
      this.send({ type: "tool.result", id: request.id, ok: false, text: error instanceof Error ? error.message : "Desktop action failed." }, ws);
    } finally {
      this.busy = false;
      this.send({ type: "agent.status", status: "ready" }, ws);
    }
  }

  private send(message: AgentMessage, socket = this.socket): void {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(1000 * 2 ** this.attempt, MAX_RECONNECT_MS);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delay);
  }
}

export function parseAgentConfig(env: NodeJS.ProcessEnv): AgentConfig {
  const backendUrl = (env.BACKEND_URL || "https://api-i81g.onrender.com").trim().replace(/\/$/, "");
  const sharedToken = (env.AGENT_SHARED_TOKEN || "").trim();
  if (!sharedToken || sharedToken.length < 24) throw new Error("AGENT_SHARED_TOKEN is missing or too short. Copy the existing secret from Render into local-agent/.env.");
  const connectTimeoutMs = Number(env.CONNECT_TIMEOUT_MS || 15000);
  if (!Number.isInteger(connectTimeoutMs) || connectTimeoutMs < 3000 || connectTimeoutMs > 60000) throw new Error("CONNECT_TIMEOUT_MS must be an integer between 3000 and 60000.");
  websocketUrl(backendUrl);
  return { backendUrl, sharedToken, connectTimeoutMs };
}