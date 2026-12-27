/**
 * Runs WebRTC audio inside the Edge that ships with Windows (echo cancellation and noise
 * suppression included) instead of native audio modules. Served on loopback only.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { isRecord, ReplicError } from "../core/errors.js";
import type { LiveCredentials, LiveToolResult } from "../providers/types.js";
import type { MediaHost, MediaHostHandlers } from "./media-host.js";
import { childEnv } from "../security/child-env.js";

const WEB_DIR = fileURLToPath(new URL("../../web/", import.meta.url));
const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; media-src blob: mediastream:; connect-src 'self' https://*.googleapis.com wss://*.googleapis.com";

export function findBrowser(explicit: string | null, env: NodeJS.ProcessEnv = process.env, exists = existsSync): string | null {
  if (explicit) return exists(explicit) ? explicit : null;
  const roots = [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter((r): r is string => Boolean(r));
  const names = [["Microsoft", "Edge", "Application", "msedge.exe"], ["Google", "Chrome", "Application", "chrome.exe"]];
  for (const name of names) for (const root of roots) if (exists(join(root, ...name))) return join(root, ...name);
  return null;
}

export function launchAppWindow(browserPath: string | null): (url: string) => ChildProcess {
  return (url) => {
    const browser = findBrowser(browserPath);
    if (!browser) throw new ReplicError("DRIVER", "Microsoft Edge or Chrome was not found (set REPLIC_BROWSER)");
    const profile = join(process.env.LOCALAPPDATA ?? homedir(), "Replic", "media-profile");
    const env = childEnv();
    return spawn(browser, [
      `--app=${url}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions",
      "--disable-sync", "--disable-background-mode", "--autoplay-policy=no-user-gesture-required", "--window-size=420,240",
    ], { env, stdio: "ignore" });
  };
}

export class EdgeMediaHost implements MediaHost {
  private server: Server | null = null;
  private sockets: WebSocketServer | null = null;
  private page: WebSocket | null = null;
  private browser: ChildProcess | null = null;
  private handlers: MediaHostHandlers | null = null;

  constructor(private readonly launch: (url: string) => ChildProcess, private readonly timeoutMs = 60_000) {}

  async start(credentials: LiveCredentials, handlers: MediaHostHandlers, signal: AbortSignal): Promise<void> {
    this.handlers = handlers;
    const token = randomBytes(24).toString("base64url");
    let port = 0;
    const server = createServer(async (req, res) => {
      const file = req.url === "/" ? "media-host.html" : req.url === "/media-host.js" ? "media-host.js" : null;
      // The Host check blocks DNS rebinding.
      if (req.method !== "GET" || req.headers.host !== `127.0.0.1:${port}` || !file) return void res.writeHead(404).end();
      try {
        const body = await readFile(join(WEB_DIR, file));
        res.writeHead(200, {
          "Content-Type": file.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8",
          "Content-Security-Policy": CSP, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
        }).end(body);
      } catch { res.writeHead(500).end("Run npm run build first"); }
    });
    this.server = server;
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });
    this.sockets = sockets;

    const connected = new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: ReplicError): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error); else resolve();
      };
      const onAbort = (): void => finish(new ReplicError("CANCELLED", "Call was cancelled"));
      const timer = setTimeout(() => finish(new ReplicError("TIMEOUT", "Live connection was not established in time")), this.timeoutMs);
      signal.addEventListener("abort", onAbort, { once: true });
      let lastError = "";
      const closed = (reason: string): void => {
        if (!settled) finish(new ReplicError("BACKEND", lastError || reason));
        else this.handlers?.onClosed(reason);
      };

      server.on("error", () => finish(new ReplicError("DRIVER", "Could not open the local audio bridge")));
      server.on("upgrade", (req, socket, head) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const given = Buffer.from(url.searchParams.get("token") ?? "");
        const valid = url.pathname === "/media" && req.headers.host === `127.0.0.1:${port}` &&
          req.headers.origin === `http://127.0.0.1:${port}` && !this.page &&
          given.length === token.length && timingSafeEqual(given, Buffer.from(token));
        if (!valid) return void socket.destroy();
        sockets.handleUpgrade(req, socket, head, (ws) => {
          this.page = ws;
          ws.on("error", () => {});
          ws.on("close", () => closed("audio window closed"));
          ws.on("message", (raw) => {
            let m: unknown;
            try { m = JSON.parse(raw.toString()); } catch { return; }
            if (!isRecord(m)) return;
            if (m.type === "ready") this.send({ type: "start", interactionId: credentials.interactionId, authToken: credentials.authToken, expiresAt: credentials.expiresAt ?? null });
            else if (m.type === "mic") handlers.onMicStarted();
            else if (m.type === "connected") finish();
            else if (m.type === "output" && (m.kind === "start" || m.kind === "stop" || m.kind === "interrupted")) handlers.onOutput(m.kind);
            else if (m.type === "error") { lastError = String(m.message).slice(0, 300); handlers.onError(lastError); }
            else if (m.type === "closed") closed(String(m.reason).slice(0, 200));
            else if (m.type === "function_call" && typeof m.callId === "string" && typeof m.name === "string" && isRecord(m.args))
              handlers.onFunctionCall({ id: m.callId.slice(0, 100), name: m.name, args: m.args });
          });
        });
      });

      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") return finish(new ReplicError("DRIVER", "No local port"));
        port = address.port;
        if (signal.aborted) return onAbort();
        try {
          this.browser = this.launch(`http://127.0.0.1:${port}/#${token}`);
          this.browser.on("error", () => closed("browser could not be started"));
          this.browser.on("exit", () => closed("audio window closed"));
        } catch (error) {
          finish(error instanceof ReplicError ? error : new ReplicError("DRIVER", "Browser launch failed"));
        }
      });
    });

    try { await connected; } catch (error) { await this.stop(); throw error; }
  }

  private send(message: Record<string, unknown>): void {
    if (this.page?.readyState === WebSocket.OPEN) this.page.send(JSON.stringify(message));
  }
  setMuted(muted: boolean): void { this.send({ type: "mute", muted }); }
  silence(): void { this.send({ type: "silence" }); }
  sendFunctionResult(callId: string, name: string, result: LiveToolResult): void { this.send({ type: "function_result", callId, name, ...result }); }

  async stop(): Promise<void> {
    this.handlers = null;
    const { page, browser, server, sockets } = this;
    this.page = this.browser = this.server = this.sockets = null;
    if (page?.readyState === WebSocket.OPEN) {
      // Give the page a moment to release the microphone and end the interaction cleanly.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2500);
        page.once("close", () => { clearTimeout(timer); resolve(); });
        page.send(JSON.stringify({ type: "stop" }));
      });
    }
    page?.terminate();
    browser?.removeAllListeners("exit");
    browser?.kill();
    sockets?.close();
    server?.closeAllConnections();
    server?.close();
  }
}
