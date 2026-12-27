# OpenComputer Engine — Render + Windows Local Agent

A TypeScript extraction/adaptation of the OpenComputer computer-use engine, separated from its Electron UI, with a Render relay and a Windows local agent.

## Layout

- `backend/` — Node/TypeScript API on the existing Render service. Holds the Gemini key, authenticates sessions, runs text chat, mints short-lived Gemini Live tokens, and relays desktop actions over WebSocket.
- `local-agent/` — Windows process that captures the screen and performs approved mouse/keyboard actions. It connects outbound to Render.
- `opencomputer-engine-source.tar.gz` — upstream-derived backend and local-agent source.
- `backend-live.ts` — Gemini Live route overlay copied into the backend during the Docker build.

Render runs only the backend. Screen capture and input automation must run on the user's own Windows computer, not on Render.

## Existing Render environment

Required names already configured on the existing service:

- `GEMINI_API_KEY`
- `AGENT_SHARED_TOKEN`

Optional:

- `GEMINI_MODEL` (text agent; defaults to `gemini-2.5-flash`)
- `GEMINI_LIVE_MODEL` (defaults to `gemini-live-1`)
- `GEMINI_LIVE_VOICE` (defaults to `Fola`)
- `FRONTEND_ORIGINS` (comma-separated exact browser origins)

Gemini Live requires a Gemini API key with Live API access (currently a paid-tier requirement). The browser receives only a short-lived, interaction-scoped token, never the server API key.

## Render deployment

The existing service remains on branch `main`, Docker runtime, repository root, Dockerfile `./Dockerfile`, and auto-deploy. The backend listens on `PORT` (default `10000`) and exposes `/health`.

## Windows local agent

Use Node.js 22.12 or newer. Extract `opencomputer-engine-source.tar.gz`, then in PowerShell:

```powershell
cd local-agent
Copy-Item .env.example .env
# Put the existing AGENT_SHARED_TOKEN from Render into .env
npm install
npm run build
npm start
```

The agent prints a six-digit pairing code valid for three minutes. Keep the agent running while using desktop control. The agent has the same Windows permissions as the signed-in user.

## Frontend API contract

All routes except `GET /health` require the bearer session token returned by pairing.

- `GET /health` — public health/configuration status; no secrets returned.
- `POST /api/pair` body `{ "code": "123456" }` — returns `{ token, expiresIn }`.
- `GET /api/status` — reports whether the Windows agent is connected and ready.
- `POST /api/chat` body `{ "messages": [{ "role": "user", "content": "..." }] }` — text chat and desktop-agent loop.
- `POST /api/live/session` — creates a Persian Gemini Live interaction and returns `interactionId`, short-lived `authToken`, model, and WebRTC transport metadata.
- `POST /api/live/tool` body `{ "id": "...", "name": "view_screen", "args": {} }` — forwards an allowed Live function call to the authenticated Windows agent and returns its result.

See [LIVE_API.md](LIVE_API.md) for the browser-side connection contract.

## Safety boundaries

- The browser never receives `GEMINI_API_KEY` or `AGENT_SHARED_TOKEN`.
- Gemini Live uses an ephemeral token scoped to one interaction.
- The local agent uses an authenticated outbound WebSocket; no inbound port forwarding is required.
- Mutating desktop actions require local confirmation by default; screen capture and wait are read-only.
- The backend only forwards declared desktop tools; it does not expose arbitrary shell or arbitrary code execution.
- Do not approve desktop actions you do not recognize.

## Scope and limitations

This is an engine extraction/adaptation, not the original Electron orb UI. The text-chat, pairing, status, Live-session, and desktop-tool bridge routes are deployed. The frontend microphone/WebRTC interface is intentionally not included yet. Windows native automation and a full Live call still require an end-to-end test on the target PC; elevated windows may not be controllable by a non-elevated agent.

Upstream project: https://github.com/andykr1k/OpenComputer (MIT). See `UPSTREAM.md`.
