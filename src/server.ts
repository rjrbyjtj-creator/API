import express, { Request, Response, NextFunction } from "express";
import { spawn, ChildProcess } from "node:child_process";
import path from "node:path";
import crypto from "node:crypto";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "25mb" }));

const PORT = Number(process.env.PORT || 10000);
const API_KEY = process.env.API_KEY || "";
const WORKER_SECRET = process.env.WORKER_SHARED_SECRET || "";
const KAGGLE_TOKEN = process.env.KAGGLE_API_TOKEN || "";
const KAGGLE_KERNEL_ID = process.env.KAGGLE_KERNEL_ID || "yjtjrjrb/ui-tars-auto-worker";
const KAGGLE_DIR = process.env.KAGGLE_DIR || path.resolve(process.cwd(), "kaggle");
const KAGGLE_BIN = process.env.KAGGLE_BIN || "/opt/kaggle/bin/kaggle";
const STALE_MS = Number(process.env.WORKER_STALE_AFTER_MS || 150000);
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS || 180000);
const STARTUP_WAIT_MS = Number(process.env.STARTUP_WAIT_MS || 50 * 60 * 1000);
const RUN_TIMEOUT = String(process.env.KAGGLE_RUN_TIMEOUT_SECONDS || 42000);

type State = {
  url: string | null;
  status: "sleeping" | "starting" | "ready" | "error";
  startedAt: number | null;
  heartbeatAt: number | null;
  launchAt: number | null;
  lastError: string | null;
  child: ChildProcess | null;
};

const worker: State = {
  url: null, status: "sleeping", startedAt: null,
  heartbeatAt: null, launchAt: null, lastError: null, child: null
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
const workerAuth = auth(WORKER_SECRET, "Unauthorized worker callback");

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
  if (worker.status === "starting" && worker.launchAt && Date.now() - worker.launchAt < 20 * 60_000) {
    return { started: false, reason: "waiting_for_kaggle_worker_callback" };
  }
  if (!KAGGLE_TOKEN) {
    worker.status = "error";
    worker.lastError = "KAGGLE_API_TOKEN is missing";
    wakeWaiters();
    return { started: false, reason: "missing_kaggle_token" };
  }

  worker.status = "starting";
  worker.url = null;
  worker.startedAt = Date.now();
  worker.launchAt = Date.now();
  worker.lastError = null;

  const child = spawn(KAGGLE_BIN, [
    "kernels", "push", "-p", KAGGLE_DIR,
    "--timeout", RUN_TIMEOUT,
    "--accelerator", "NvidiaTeslaT4"
  ], {
    env: { ...process.env, KAGGLE_API_TOKEN: KAGGLE_TOKEN },
    stdio: ["ignore", "pipe", "pipe"]
  });
  worker.child = child;
  console.log("[launcher] submitted Kaggle kernel:", KAGGLE_KERNEL_ID);
  child.stdout?.on("data", (chunk: Buffer) => console.log("[kaggle]", chunk.toString().trimEnd()));
  child.stderr?.on("data", (chunk: Buffer) => console.error("[kaggle]", chunk.toString().trimEnd()));
  child.on("error", (error) => {
    worker.status = "error";
    worker.lastError = error.message;
    worker.child = null;
    wakeWaiters();
    console.error("[launcher] Kaggle CLI error:", error);
  });
  child.on("close", (code) => {
    console.log("[launcher] Kaggle CLI exited:", code);
    worker.child = null;
    if (code !== 0 && worker.status !== "ready") {
      worker.status = "error";
      worker.lastError = `kaggle kernels push exited with code ${code}`;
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
          message: "Kaggle worker did not become ready before the startup wait expired.",
          code: "MODEL_START_TIMEOUT",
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
