# Desktop UI interface (IPC protocol 1)

The UI's privileged process (for Electron, the main process) starts the engine and owns its pipes. There is no port or named pipe.

```ts
const engine = EngineClient.launch({ cwd: replicDirectory, nodePath: "node" }); // cwd holds .env
engine.onEvent((event) => window.webContents.send("replic:event", event));
engine.onLog((line) => console.error("[REPLIC]", line));
const status = await engine.call("status");
await engine.call("chat.send", { text: "سلام" });
await engine.close(); // stops the engine and revokes every grant
```

`EngineClient` is exported from the package. Build first (`npm run build`). `npm run start:ipc` runs the engine alone for manual testing.

## Wire format

One JSON object per line, UTF-8. stdout carries only the protocol; logs go to stderr.

| Direction | Message |
|---|---|
| engine → UI, first | `{"type":"hello","protocol":1,"version":"0.2.0"}` |
| UI → engine | `{"id":1,"method":"chat.send","params":{"text":"…"}}` |
| engine → UI | `{"type":"response","id":1,"ok":true,"result":…}` |
| engine → UI | `{"type":"response","id":1,"ok":false,"error":{"code":"BUSY","message":"…"}}` |
| engine → UI | `{"type":"event","name":"LIVE_STARTED","seq":7,"at":0,"data":{…}}` |
| engine → UI, startup failure | `{"type":"fatal","error":{"code":"CONFIG","message":"…"}}` |

Requests run concurrently, so `chat.cancel` and `panic` work while `chat.send` is pending. A line is at most 64 KiB and at most 16 requests may be in progress (`panic`, `engine.emergency_stop`, `chat.cancel` and `tools.cancel` are exempt). An oversized line ends the session.

## Methods

| Method | Params | Result |
|---|---|---|
| `status` | | `{version, backend, paired, live, microphone, pendingTools, screenGranted, mouseGranted, rssMb}` |
| `pair` | `code` (six digits) | |
| `pairing.request` | | code arrives as `PAIRING_REQUIRED` |
| `chat.send` | `text` | `{reply}` |
| `chat.cancel` | | `{cancelled}` |
| `chat.reset` | | |
| `live.start`, `live.stop`, `live.silence` | | |
| `live.mute` | `muted` | |
| `permissions.grantScreen`, `permissions.grantMouse` | `minutes` (≤ 30) | |
| `permissions.revokeScreen`, `permissions.revokeMouse`, `permissions.revoke` | | |
| `monitors.list` | | array of monitors |
| `monitors.select` | `index` (number or `null`) | |
| `panic` | | |

Unknown methods and missing or extra params are rejected with `INVALID_INPUT`.

Event names and payloads are those of `EventPayloads` in `src/events/event-bus.ts`, except that `summary` is removed.

## Rules for the UI

- **It cannot approve actions.** Approval stays in the engine's native dialog. Show `TOOL_APPROVAL_REQUIRED` as "waiting for your approval".
- **Spawn the engine directly, not through a shell.** The engine refuses to click or type into windows of its parent process.
- **Do not forward `call` blindly to a web renderer.** Expose only the methods each screen needs, and check the sender.
- Electron's own executable is not Node: pass `nodePath`, or set `ELECTRON_RUN_AS_NODE=1` in `env`.

Additional methods exposed by the engine's allowlist:

| Method | Params | Result |
|---|---|---|
| `engine.start`, `engine.stop`, `engine.emergency_stop` | | |
| `backend.status` | | `{connected, ready}` |
| `screen.capture` | | Permission-gated screenshot object; approval remains in the native dialog |
| `tools.cancel` | | Cancels pending desktop tools |

The UI may request `screen.capture`, but it cannot grant itself screen access: the engine still applies its local permission policy and native approval dialog.
