#!/usr/bin/env node
/** Entry point for a desktop UI: the engine speaks JSON lines on stdin and stdout. */
import { loadConfig } from "./config/config.js";
import { ReplicEngine } from "./core/engine.js";
import { toReplicError } from "./core/errors.js";
import { EngineFacade } from "./integration/engine-facade.js";
import { serveIpc } from "./integration/ipc-server.js";

// stdout carries the protocol and nothing else.
console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);

async function main(): Promise<void> {
  try { process.loadEnvFile(".env"); } catch { /* environment variables may be set directly */ }
  const engine = new ReplicEngine(loadConfig());
  // The UI that spawned us holds the grant buttons; the model must never operate it.
  engine.protectProcess(process.ppid);
  const facade = new EngineFacade(engine);
  const closed = serveIpc(facade, process.stdin, process.stdout);
  const quit = (): void => { process.stdin.destroy(); };
  process.once("SIGINT", quit);
  process.once("SIGTERM", quit);
  facade.start();
  await closed;
  await facade.stop();
  process.stdin.destroy();
}

main().catch((error: unknown) => {
  const failure = toReplicError(error, "CONFIG");
  process.stdout.write(JSON.stringify({ type: "fatal", error: { code: failure.code, message: failure.message } }) + "\n");
  process.exitCode = 1;
});
