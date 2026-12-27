# REPLIC Engine

REPLIC is a headless, Windows-first desktop AI engine. It keeps desktop I/O local and uses the existing REPLIC backend as its control plane. The UI is intentionally outside this repository package and can connect through the parent-owned stdio IPC bridge (`EngineClient`).

> **Status: engineering preview.** This source has not yet completed supervised end-to-end testing on the target Windows PC. Gemini Live, physical input, microphone permissions, DPI/multi-monitor behavior, and real backend pairing must be verified before calling it production-ready.

## Design principles

- Cloud AI only; no local large language model.
- No permanent Gemini API key in the desktop process.
- Fixed, validated desktop tools; no arbitrary shell or code execution.
- Local approval and fail-closed behavior for protected actions.
- On-demand screen capture only.
- Live call state is independent of UI visibility and animation.
- The UI bridge is local stdio IPC; no public TCP port is opened.
- Explicit child-process environment allowlists.
- Cancellation reaches the helper; if it must be retired, a fresh helper attempts to release potentially held keys/buttons. Always inspect the desktop before retrying.

## Requirements

- Windows 10/11
- Node.js 22.12 or newer
- Microsoft Edge or Google Chrome
- 8 GB RAM target; cloud AI is used

## Setup

```powershell
npm ci
Copy-Item .env.example .env
# Edit .env with the private development values
npm run typecheck
npm test
npm run build
npm start
```

The current backend agent WebSocket still authenticates with a shared Render secret. This is a **private-development adapter only**, not a safe credential model for distributing the desktop application. Set `REPLIC_AUTH_MODE=shared-token-dev` explicitly to opt into it. Do not ship that secret to end users. Production distribution requires backend-issued, per-device revocable credentials; see `docs/BACKEND_SECURITY_MIGRATION.md`.

## Commands

```text
help
status
code
pair <six-digit-code>
chat <message>
live start|stop|mute|unmute|silence
grant screen <minutes>
grant mouse <minutes>
revoke
monitors
monitor <index>
panic
quit
```

## Repository map

- `src/core`: composition root and engine lifecycle
- `src/backend`, `src/transport`, `src/session`: backend and agent connectivity
- `src/tools`, `src/permissions`, `src/security`: allowlisted tools and local authorization
- `src/computer`, `native/windows`: fixed Windows operations
- `src/screen`: on-demand capture and coordinate mapping
- `src/live`, `web`: Gemini Live WebRTC media host
- `src/events`, `src/integration`: typed events, stdio IPC server/client and UI facade

## Validation status

See `docs/STATUS_AND_GAPS.md` for verified checks and outstanding Windows/Live/backend acceptance tests. No production Render deployment is performed by this repository.
