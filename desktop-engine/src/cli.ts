#!/usr/bin/env node
/** Headless host for the engine. A graphical UI would replace this file, not the engine. */
import { createInterface } from "node:readline";
import { createWindowsHelper, WindowsDriver } from "./computer/windows-driver.js";
import { loadConfig, type Config } from "./config/config.js";
import { ReplicEngine } from "./core/engine.js";
import { toReplicError } from "./core/errors.js";
import { findBrowser } from "./live/edge-media-host.js";
import type { ChatMessage } from "./providers/types.js";

const HELP = `pair <code> | code | status | chat <text> | live start|stop|mute|unmute|silence
grant screen <min> | grant mouse <min> | revoke | monitors | monitor <n> | panic | help | quit`;

async function doctor(config: Config): Promise<boolean> {
  let healthy = true;
  const check = async (name: string, run: () => Promise<string>): Promise<void> => {
    try { console.log(`[OK]   ${name}: ${await run()}`); }
    catch (error) { healthy = false; console.log(`[FAIL] ${name}: ${toReplicError(error).message}`); }
  };
  const driver = new WindowsDriver(createWindowsHelper(config.helperIdleMs));
  await check("node", async () => process.version);
  await check("monitors", async () => (await driver.monitors()).map((m) => `#${m.index} ${m.width}x${m.height}`).join(", "));
  await check("screen capture (kept in memory only)", async () => {
    const primary = (await driver.monitors())[0]!;
    const shot = await driver.capture(primary, { maxDim: 640, quality: 50, maxBytes: 500_000 });
    return `${shot.width}x${shot.height}`;
  });
  await check("audio browser", async () => findBrowser(config.browserPath) ?? Promise.reject(new Error("Edge/Chrome not found")));
  await check("backend", async () => {
    const response = await fetch(config.backendUrl + "/health", { signal: AbortSignal.timeout(90_000) });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return body.slice(0, 300);
  });
  driver.dispose();
  return healthy;
}

async function main(): Promise<void> {
  try { process.loadEnvFile(".env"); } catch { /* environment variables may be set directly */ }
  const config = loadConfig();
  if (process.argv.includes("--doctor")) { process.exitCode = (await doctor(config)) ? 0 : 1; return; }

  const engine = new ReplicEngine(config);
  const history: ChatMessage[] = [];
  engine.events.subscribe(({ type, payload }) => {
    if (type === "PAIRING_REQUIRED") console.log(`\nPairing code: ${payload.pairingCode}  ->  type: pair ${payload.pairingCode}`);
    else if (type === "TOOL_APPROVAL_REQUIRED") console.log(`[approval dialog] ${payload.tool}`);
    else if (type === "TOOL_FAILED") console.log(`[tool ${payload.tool}] ${payload.message}`);
    else if (type === "ENGINE_ERROR") console.log(`[error] ${payload.message}`);
    else if (!type.startsWith("SCREEN_") && type !== "TOOL_REQUESTED") console.log(`[${type}]`);
  });

  const lines = createInterface({ input: process.stdin, output: process.stdout });
  let quitting = false;
  const quit = async (): Promise<void> => {
    if (quitting) return;
    quitting = true;
    await engine.stop();
    lines.close();
  };
  process.once("SIGINT", () => void quit());
  process.once("SIGTERM", () => void quit());
  lines.on("SIGINT", () => void quit());
  lines.on("close", () => void quit());

  async function run(input: string): Promise<void> {
    const [command = "", ...rest] = input.trim().split(/\s+/);
    const arg = rest.join(" ");
    switch (command) {
      case "": return;
      case "help": return console.log(HELP);
      case "pair": return engine.pair(arg);
      case "code": return engine.requestPairingCode();
      case "status": return console.log(engine.status());
      case "chat": {
        if (!arg) return console.log("chat <text>");
        history.push({ role: "user", content: arg });
        try {
          const reply = await engine.chat(history.slice(-20));
          history.push(reply);
          console.log(reply.content);
        } catch (error) { history.pop(); throw error; }
        return;
      }
      case "live":
        if (arg === "start") return engine.startLive();
        if (arg === "stop") return engine.stopLive();
        if (arg === "mute" || arg === "unmute") return engine.setMicrophoneMuted(arg === "mute");
        if (arg === "silence") return engine.silenceOutput();
        return console.log(HELP);
      case "grant": {
        const ms = Number(rest[1]) * 60_000;
        if (rest[0] === "screen") engine.permissions.grantScreen(ms);
        else if (rest[0] === "mouse") engine.permissions.grantStandard(ms);
        return console.log(HELP.split("\n")[1], engine.status().screenGranted ? "(screen granted)" : "");
      }
      case "revoke": return engine.permissions.revokeAll();
      case "monitors": return console.log(await engine.screen.monitors());
      case "monitor": return engine.screen.selectMonitor(/^\d+$/.test(arg) ? Number(arg) : null);
      case "panic": return engine.emergencyStop();
      case "quit": return quit();
      default: return console.log(HELP);
    }
  }

  // Commands run concurrently so "live stop" and "panic" work while a chat is in progress.
  lines.on("line", (line) => void run(line).catch((error: unknown) => console.log(`[error] ${toReplicError(error).message}`)));
  console.log("REPLIC engine. Type help.");
  engine.start();
}

main().catch((error: unknown) => {
  console.error(toReplicError(error, "CONFIG").message);
  process.exitCode = 1;
});
