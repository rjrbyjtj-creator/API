const { contextBridge, ipcRenderer } = require("electron");

const call = (method, params = {}) => ipcRenderer.invoke("replic:call", { method, params });

contextBridge.exposeInMainWorld("REPLIKDesktop", Object.freeze({
  isDesktopApp: true,
  start: () => call("engine.start"),
  stop: () => call("engine.stop"),
  status: () => call("status"),
  requestPairingCode: () => call("pairing.request"),
  pair: (code) => call("pair", { code: String(code || "") }),
  chat: (text) => call("chat.send", { text: String(text || "") }),
  tools: () => call("tools.list"),
  setToolEnabled: (name, enabled) => call("tools.setEnabled", { name: String(name || ""), enabled: enabled === true }),
  grantScreen: (minutes) => call("permissions.grantScreen", { minutes }),
  grantMouse: (minutes) => call("permissions.grantMouse", { minutes }),
  revoke: () => call("permissions.revoke"),
  emergencyStop: () => call("panic"),
  onEvent: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => {
      try { callback(payload); } catch (_) { /* isolate renderer listeners */ }
    };
    ipcRenderer.on("replic:event", listener);
    return () => ipcRenderer.removeListener("replic:event", listener);
  }
}));
