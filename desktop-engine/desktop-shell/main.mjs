import { app, BrowserWindow, ipcMain, shell } from "electron";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const shellRoot = dirname(fileURLToPath(import.meta.url));
const APP_ORIGIN = "https://rjrbyjtj-creator.github.io";
const APP_URL = APP_ORIGIN + "/Madar-F/ai-preview/";
const ALLOWED_METHODS = new Set([
  "status", "backend.status", "pairing.request", "pair", "chat.send",
  "tools.list", "tools.setEnabled", "permissions.grantScreen",
  "permissions.grantMouse", "permissions.revoke", "panic",
  "live.start", "live.stop", "live.mute", "live.silence",
  "screen.capture", "tools.cancel", "monitors.list", "monitors.select"
]);

let mainWindow = null;
let engineClient = null;
let engineClientLoading = null;

function engineRoot() {
  return app.isPackaged ? join(process.resourcesPath, "replic-engine") : resolve(shellRoot, "..");
}

function ensureUserConfig() {
  const directory = join(app.getPath("userData"), "replic-engine");
  mkdirSync(directory, { recursive: true });
  const envPath = join(directory, ".env");
  if (!existsSync(envPath)) copyFileSync(join(engineRoot(), ".env.example"), envPath);
  return directory;
}

function isTrustedFrame(frame) {
  try {
    return new URL(frame?.url || "").origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

async function ensureEngine() {
  if (engineClient) return engineClient;
  if (engineClientLoading) return engineClientLoading;
  engineClientLoading = (async () => {
    const root = engineRoot();
    const entry = join(root, "dist", "src", "integration", "ipc-client.js");
    const { EngineClient } = await import(pathToFileURL(entry).href);
    const client = EngineClient.launch({
      cwd: ensureUserConfig(),
      nodePath: process.execPath,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
    });
    engineClient = client;
    client.onEvent((event) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("replic:event", event);
    });
    client.onLog((line) => {
      if (line) process.stderr.write("[REPLIC] " + line.slice(0, 1000) + "\n");
    });
    client.exited.finally(() => {
      if (engineClient === client) engineClient = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("replic:event", { name: "ENGINE_PROCESS_EXITED", data: {} });
      }
    });
    return client;
  })();
  try {
    return await engineClientLoading;
  } finally {
    engineClientLoading = null;
  }
}

async function stopEngine() {
  const client = engineClient;
  engineClient = null;
  if (client) await client.close();
  return { stopped: true };
}

ipcMain.handle("replic:call", async (event, payload) => {
  if (!isTrustedFrame(event.senderFrame)) throw new Error("Untrusted renderer origin");
  const method = payload && typeof payload.method === "string" ? payload.method : "";
  const params = payload && payload.params && typeof payload.params === "object" && !Array.isArray(payload.params) ? payload.params : {};
  if (!ALLOWED_METHODS.has(method) && method !== "engine.start" && method !== "engine.stop") {
    throw new Error("Desktop method is not allowed");
  }
  if (method === "engine.start") {
    const client = await ensureEngine();
    return client.call("status");
  }
  if (method === "engine.stop") return stopEngine();
  if (method === "status" && !engineClient) return { running: false, paired: false, backend: false, pendingTools: 0 };
  const client = await ensureEngine();
  return client.call(method, params);
});

function openExternal(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") void shell.openExternal(parsed.href);
  } catch (_) { /* invalid external URL */ }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#191919",
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(shellRoot, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin !== APP_ORIGIN) {
        event.preventDefault();
        openExternal(url);
      }
    } catch (_) {
      event.preventDefault();
    }
  });
  mainWindow.on("closed", () => { mainWindow = null; });
  void mainWindow.loadURL(APP_URL);
}

app.whenReady().then(() => {
  ensureUserConfig();
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("before-quit", (event) => {
  if (!engineClient) return;
  event.preventDefault();
  void stopEngine().finally(() => app.quit());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
