# REPLIC architecture

## Runtime boundaries

- **Core (`src/core`)** owns lifecycle and dependency composition.
- **Provider (`src/providers`)** hides Gemini/backend-specific behavior from core.
- **Backend and transport (`src/backend`, `src/transport`, `src/session`)** handle authenticated HTTP and outbound WSS.
- **Tool system (`src/tools`)** validates and serializes allowlisted desktop operations.
- **Permissions/security (`src/permissions`, `src/security`)** enforce local policy and child-process isolation.
- **Computer/screen (`src/computer`, `src/screen`, `native/windows`)** are the only OS boundary.
- **Live/audio (`src/live`, `src/audio`, `web`)** own the independent voice session and browser media host.
- **Events/integration (`src/events`, `src/integration`)** provide typed events and the stdio IPC bridge for the UI.

## Trust boundaries

The model, backend messages, web content and tool arguments are untrusted. All inbound tool requests are schema-validated and resolved through the local registry. Sensitive operations require a local approver. The browser media host is served on loopback with a one-time random bridge token and strict Host/Origin checks. Child processes receive only an explicit OS environment allowlist.

## Cancellation semantics

Cancellation reaches the native helper through `AbortSignal`. If a helper must be retired during a mouse or key operation, a fresh helper sends a release-only request for any potentially held buttons or keys. The caller must still treat the final desktop outcome as uncertain and inspect the screen before retrying. Timeouts also retire the helper.

## Live state

Live call state is owned by `LiveEngine`; it does not depend on any panel, orb, animation or UI visibility. The browser media host receives only the ephemeral Live credentials needed for the current session. Reconnection is attempted only while a valid expiry timestamp is available. If the token is expired or expiry is unavailable, the call is stopped and a new backend session is required.

## UI boundary

`EngineFacade` provides the UI control surface; `EngineClient` and `serveIpc` carry it over a parent-owned stdio pipe. The protocol is allowlisted, bounded and correlated by request ID. It is not a TCP listener or a Windows named pipe. The privileged UI process must spawn the engine directly, and renderer-facing methods must validate their sender.
