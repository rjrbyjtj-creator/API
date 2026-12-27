# UI integration

The desktop UI connects to the engine through the stdio IPC protocol implemented in `src/integration/` and `src/ipc-main.ts`. The privileged UI process (for Electron, the main process) must launch the engine directly as a child process using `EngineClient`; do not put a shell between them and do not expose a TCP port.

## Available bridge

- `EngineClient.launch({ cwd, env, nodePath })` starts `dist/src/ipc-main.js`.
- Requests are JSON lines with numeric IDs, method names and validated parameter objects.
- Responses correlate to request IDs; engine events arrive through `onEvent` and logs through `onLog`.
- The server has a fixed allowlist, a 64 KiB input line limit and a 16-request concurrency limit. `panic`, `engine.emergency_stop`, `chat.cancel` and `tools.cancel` can bypass the concurrency cap.
- The engine records the parent process ID and refuses to operate windows owned by that UI process.
- Closing the client pipe stops the engine and revokes permissions.

See `docs/en/IPC.md` for the wire contract and method list.

## Security rules for the UI

1. Keep `EngineClient` in the privileged main process. Never forward arbitrary IPC method names from a web renderer; expose a narrow set of app-specific methods and validate the renderer sender.
2. The UI cannot approve actions. All sensitive approvals remain in the engine's native Windows dialog.
3. `screen.capture` is permission-gated by `ReplicEngine.captureScreen()`; never call `ScreenEngine.capture()` directly from the UI.
4. Do not return the shared backend token or temporary Live credentials to a renderer.
5. Do not create a public TCP endpoint as a shortcut. The current transport is the parent-owned stdio pipe, not a named pipe or network socket.
6. The current shared-token backend mode is private-development only. Public distribution requires per-device, revocable credentials from the backend.

## Still required

- Integrate the bridge with the actual frontend process model.
- Test the bridge on the target Windows machine, including UI close, child crash, reconnect, and emergency stop.
- Review Electron sender validation and any renderer-facing API once the UI source is available.
- Complete the physical Windows, Live, microphone, DPI and multi-monitor acceptance tests.

Live state remains independent from panel visibility and animation. Hiding a panel must not stop the call.
