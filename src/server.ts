import express, { Request, Response, NextFunction } from "express";
import { spawn, ChildProcess } from "node:child_process";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "25mb" }));

const PORT = Number(process.env.PORT || 10000);
const API_KEY = process.env.API_KEY || "";
const KAGGLE_TOKEN = process.env.KAGGLE_API_TOKEN || "";
const KAGGLE_KERNEL_ID = process.env.KAGGLE_KERNEL_ID || "yjtjrjrb/ui-tars-auto-worker";
const KAGGLE_DIR = process.env.KAGGLE_DIR || path.resolve(process.cwd(), "kaggle");
const KAGGLE_BIN = process.env.KAGGLE_BIN || "/opt/kaggle/bin/kaggle";
const STALE_MS = Number(process.env.WORKER_STALE_AFTER_MS || 150000);
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS || 180000);
// Render terminates long-running HTTP responses at its proxy timeout. Never hold a
// chat request open while Kaggle downloads/builds the model; return a retryable 503.
const STARTUP_WAIT_MS = Math.min(Number(process.env.STARTUP_WAIT_MS || 75_000), 85_000);
const RUN_TIMEOUT = String(process.env.KAGGLE_RUN_TIMEOUT_SECONDS || 42000);

type State = {
  url: string | null;
  status: "sleeping" | "starting" | "ready" | "error";
  startedAt: number | null;
  heartbeatAt: number | null;
  launchAt: number | null;
  lastError: string | null;
  child: ChildProcess | null;
  launchDir: string | null;
};

const worker: State = {
  url: null, status: "sleeping", startedAt: null,
  heartbeatAt: null, launchAt: null, lastError: null, child: null, launchDir: null
};

const readyWaiters = new Set<() => void>();

function wakeWaiters(): void {
  for (const wake of readyWaiters) wake();
  readyWaiters.clear();
}

function waitUntilReady(timeoutMs: number): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      readyWaiters.delete(finish);
      resolve(ready());
    };
    const timer = setTimeout(finish, timeoutMs);
    readyWaiters.add(finish);
  });
}

function constantTimeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function token(req: Request): string {
  const header = req.header("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

function auth(expected: string, message: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!expected || !constantTimeEqual(token(req), expected)) {
      res.status(401).json({ error: message });
      return;
    }
    next();
  };
}

const apiAuth = auth(API_KEY, "Unauthorized");
let bootstrapTokenHash: string | null = null;
let bootstrapExpiresAt = 0;
let workerSessionToken: string | null = null;

function workerAuth(req: Request, res: Response, next: NextFunction): void {
  const supplied = token(req);
  if (!workerSessionToken || !constantTimeEqual(supplied, workerSessionToken)) {
    res.status(401).json({ error: "Unauthorized worker callback" });
    return;
  }
  next();
}

function cleanWorkerUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".trycloudflare.com")) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function ready(): boolean {
  if (!worker.url || !worker.heartbeatAt) return false;
  if (Date.now() - worker.heartbeatAt > STALE_MS) {
    worker.url = null;
    worker.status = "sleeping";
    return false;
  }
  return worker.status === "ready";
}

function launch(): { started: boolean; reason: string } {
  if (ready()) return { started: false, reason: "worker_already_ready" };
  if (worker.child && worker.child.exitCode === null) {
    return { started: false, reason: "kaggle_cli_still_running" };
  }
  if (worker.status === "starting" && worker.launchAt && Date.now() - worker.launchAt < 55 * 60_000) {
    return { started: false, reason: "waiting_for_kaggle_worker_callback" };
  }
  if (!KAGGLE_TOKEN) {
    worker.status = "error";
    worker.lastError = "KAGGLE_API_TOKEN is missing";
    wakeWaiters();
    return { started: false, reason: "missing_kaggle_token" };
  }

  let launchDir: string | null = null;
  try {
    const bootstrapToken = crypto.randomBytes(32).toString("hex");
    bootstrapTokenHash = crypto.createHash("sha256").update(bootstrapToken).digest("hex");
    bootstrapExpiresAt = Date.now() + 30 * 60_000;
    workerSessionToken = null;

    launchDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-tars-kaggle-"));
    fs.cpSync(KAGGLE_DIR, launchDir, { recursive: true });
    const workerPath = path.join(launchDir, "worker.py");
    const workerCode = fs.readFileSync(workerPath, "utf8");
    if (!workerCode.includes("__WORKER_BOOTSTRAP_TOKEN__")) {
      throw new Error("Worker bootstrap placeholder is missing");
    }
    fs.writeFileSync(workerPath, workerCode.replace("__WORKER_BOOTSTRAP_TOKEN__", bootstrapToken), "utf8");
  } catch (error) {
    if (launchDir) fs.rmSync(launchDir, { recursive: true, force: true });
    bootstrapTokenHash = null;
    bootstrapExpiresAt = 0;
    worker.status = "error";
    worker.lastError = error instanceof Error ? error.message : String(error);
    wakeWaiters();
    return { started: false, reason: "worker_bootstrap_failed" };
  }

  if (!launchDir) {
    worker.status = "error";
    worker.lastError = "Could not prepare temporary Kaggle worker directory";
    wakeWaiters();
    return { started: false, reason: "worker_bootstrap_failed" };
  }

  worker.status = "starting";
  worker.url = null;
  worker.startedAt = Date.now();
  worker.launchAt = Date.now();
  worker.lastError = null;
  worker.launchDir = launchDir;

  const child = spawn(KAGGLE_BIN, [
    "kernels", "push", "-p", launchDir,
    "--timeout", RUN_TIMEOUT,
    "--accelerator", "NvidiaTeslaT4"
  ], {
    env: { ...process.env, KAGGLE_API_TOKEN: KAGGLE_TOKEN },
    stdio: ["ignore", "pipe", "pipe"]
  });
  worker.child = child;
  let kaggleOutput = "";
  const rememberKaggleOutput = (chunk: Buffer, stream: "stdout" | "stderr") => {
    const line = chunk.toString();
    kaggleOutput = (kaggleOutput + `\\n[${stream}] ${line}`).slice(-6000);
    (stream === "stderr" ? console.error : console.log)(`[kaggle:${stream}]`, line.trimEnd());
  };
  console.log("[launcher] submitted Kaggle kernel:", KAGGLE_KERNEL_ID);
  child.stdout?.on("data", (chunk: Buffer) => rememberKaggleOutput(chunk, "stdout"));
  child.stderr?.on("data", (chunk: Buffer) => rememberKaggleOutput(chunk, "stderr"));
  child.on("error", (error) => {
    worker.status = "error";
    worker.lastError = `${error.message}${kaggleOutput ? `\\n${kaggleOutput}` : ""}`.slice(-7000);
    worker.child = null;
    if (worker.launchDir) fs.rmSync(worker.launchDir, { recursive: true, force: true });
    worker.launchDir = null;
    wakeWaiters();
    console.error("[launcher] Kaggle CLI error:", error);
  });
  child.on("close", (code) => {
    console.log("[launcher] Kaggle CLI exited:", code);
    worker.child = null;
    if (worker.launchDir) fs.rmSync(worker.launchDir, { recursive: true, force: true });
    worker.launchDir = null;
    if (code !== 0 && worker.status !== "ready") {
      worker.status = "error";
      worker.lastError = `kaggle kernels push exited with code ${code}${kaggleOutput ? `\\n${kaggleOutput}` : ""}`.slice(-7000);
      wakeWaiters();
    }
  });
  return { started: true, reason: "kaggle_execution_submitted" };
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "ui-tars-launch-manager",
    workerStatus: ready() ? "ready" : worker.status,
    timestamp: new Date().toISOString()
  });
});

app.get("/admin/status", apiAuth, (_req, res) => {
  res.json({
    workerStatus: ready() ? "ready" : worker.status,
    workerUrl: worker.url,
    startedAt: worker.startedAt,
    heartbeatAt: worker.heartbeatAt,
    lastError: worker.lastError,
    launchRunning: Boolean(worker.child && worker.child.exitCode === null)
  });
});

app.post("/admin/launch", apiAuth, (_req, res) => {
  const result = launch();
  res.status(result.started ? 202 : ready() ? 200 : 503).json({ ...result, workerStatus: worker.status });
});

app.post("/internal/worker/exchange", (req, res) => {
  const supplied = token(req);
  const suppliedHash = crypto.createHash("sha256").update(supplied).digest("hex");
  if (!bootstrapTokenHash || Date.now() > bootstrapExpiresAt ||
      !constantTimeEqual(suppliedHash, bootstrapTokenHash)) {
    res.status(401).json({ error: "Invalid or expired bootstrap token" });
    return;
  }
  bootstrapTokenHash = null;
  bootstrapExpiresAt = 0;
  workerSessionToken = crypto.randomBytes(32).toString("hex");
  res.json({ sessionToken: workerSessionToken });
});

app.post("/internal/worker/ready", workerAuth, (req, res) => {
  const url = cleanWorkerUrl(req.body?.workerUrl);
  if (!url) {
    res.status(400).json({ error: "workerUrl must be a valid HTTPS Cloudflare Quick Tunnel URL" });
    return;
  }
  worker.url = url;
  worker.status = "ready";
  worker.heartbeatAt = Date.now();
  worker.lastError = null;
  wakeWaiters();
  console.log("[worker] ready:", url);
  res.json({ ok: true });
});

app.post("/internal/worker/heartbeat", workerAuth, (req, res) => {
  const url = cleanWorkerUrl(req.body?.workerUrl);
  if (!url) {
    res.status(400).json({ error: "Invalid workerUrl" });
    return;
  }
  worker.url = url;
  worker.status = "ready";
  worker.heartbeatAt = Date.now();
  worker.lastError = null;
  wakeWaiters();
  res.json({ ok: true, timestamp: worker.heartbeatAt });
});

async function proxy(req: Request, res: Response): Promise<void> {
  if (!ready()) {
    const launchResult = launch();
    if (worker.status === "error") {
      res.status(503).json({
        error: { message: "Could not start Kaggle worker.", code: "WORKER_LAUNCH_FAILED", detail: worker.lastError, launch: launchResult }
      });
      return;
    }

    console.log("[request] waiting for UI-TARS worker to become ready");
    const becameReady = await waitUntilReady(STARTUP_WAIT_MS);
    if (!becameReady) {
      res.setHeader("Retry-After", "30");
      res.status(503).json({
        error: {
          message: "Kaggle worker is still starting. Retry this request shortly; the model is started automatically.",
          code: "MODEL_STARTING",
          workerStatus: worker.status,
          detail: worker.lastError
        }
      });
      return;
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(`${worker.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req.body ?? {}),
      signal: controller.signal
    });
    res.status(upstream.status);
    res.setHeader("content-type", upstream.headers.get("content-type") || "application/json");
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    worker.url = null;
    worker.status = "sleeping";
    const result = launch();
    res.status(502).json({
      error: {
        message: "Kaggle worker is unreachable; restart requested.",
        code: "WORKER_UNREACHABLE",
        launch: result,
        detail: error instanceof Error ? error.message : String(error)
      }
    });
  } finally {
    clearTimeout(timeout);
  }
}

app.post("/v1/chat/completions", apiAuth, (req, res) => { void proxy(req, res); });
app.post("/v1/ui-tars/act", apiAuth, (req, res) => { void proxy(req, res); });
app.post("/v1/ui-tars/ground", apiAuth, (req, res) => { void proxy(req, res); });

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[http] unhandled error:", err);
  res.status(500).json({ error: { message: "Internal server error" } });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`UI-TARS Launch Manager listening on port ${PORT}`);
  console.log("Kaggle kernel:", KAGGLE_KERNEL_ID);
});
