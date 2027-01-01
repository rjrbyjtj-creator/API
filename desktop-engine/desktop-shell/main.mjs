import { app, BrowserWindow, ipcMain } from "electron";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const shellRoot = dirname(fileURLToPath(import.meta.url));
const TRUSTED_PAGE = pathToFileURL(join(shellRoot, "index.html")).href;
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

function engineEnvironment() {
  const allowed = [
    "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA",
    "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "ComSpec", "PATHEXT",
    "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "NUMBER_OF_PROCESSORS",
    "HOMEDRIVE", "HOMEPATH"
  ];
  const env = {};
  for (const key of allowed) if (process.env[key]) env[key] = process.env[key];
  env.ELECTRON_RUN_AS_NODE = "1";
  return env;
}

function isTrustedFrame(frame) { return frame?.url === TRUSTED_PAGE; }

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
      env: engineEnvironment()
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
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("replic:event", { name: "ENGINE_PROCESS_EXITED", data: {} });
    });
    return client;
  })();
  try { return await engineClientLoading; }
  finally { engineClientLoading = null; }
}

async function stopEngine() {
  const client = engineClient;
  engineClient = null;
  if (client) await client.close();
  return { stopped: true };
}

ipcMain.handle("replic:call", async (event, payload) => {
  if (!isTrustedFrame(event.senderFrame)) throw new Error("Untrusted renderer frame");
  const method = payload && typeof payload.method === "string" ? payload.method : "";
  const params = payload && payload.params && typeof payload.params === "object" && !Array.isArray(payload.params) ? payload.params : {};
  if (!ALLOWED_METHODS.has(method) && method !== "engine.start" && method !== "engine.stop") throw new Error("Desktop method is not allowed");
  if (method === "engine.stop") return stopEngine();
  const client = await ensureEngine();
  if (method === "engine.start") {
    await client.call("status");
    return { running: true };
  }
  return client.call(method, params);
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180, height: 820, minWidth: 760, minHeight: 620,
    backgroundColor: "#111318", autoHideMenuBar: true,
    webPreferences: {
      preload: join(shellRoot, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => { if (url !== TRUSTED_PAGE) event.preventDefault(); });
  mainWindow.on("closed", () => { mainWindow = null; });
  void mainWindow.loadFile(join(shellRoot, "index.html"));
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
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
