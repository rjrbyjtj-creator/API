# OpenComputer Engine — Render + Windows Local Agent

A TypeScript extraction/adaptation of the OpenComputer computer-use engine, separated from its Electron UI.

## Layout

- `backend/` — Node/TypeScript API deployed on the existing Render service. Holds the Gemini key, pairs the frontend, runs the multimodal tool loop, and relays desktop actions over WebSocket.
- `local-agent/` — Windows process that captures the screen and performs approved mouse/keyboard actions. It connects outbound to Render.
- `opencomputer-engine-source.tar.gz` — source archive containing `backend/` and `local-agent/`.

Render runs only the backend. Screen capture and input automation must run on the user's own Windows computer, not on Render.

## Existing Render environment

The existing service already has the required names:

- `GEMINI_API_KEY`
- `AGENT_SHARED_TOKEN`

Optional:

- `GEMINI_MODEL` (defaults to `gemini-2.5-flash`)
- `FRONTEND_ORIGINS` (comma-separated exact browser origins)

`FRONTEND_SERVER_TOKEN` is not exposed to the browser and is not used by this pairing flow. No existing secret needs to be replaced.

## Render deployment

The existing Render service should remain on branch `main`, Docker runtime, repository root, Dockerfile `./Dockerfile`, and auto-deploy enabled. The backend listens on `PORT` (default `10000`) and exposes `/health`.

## Windows local agent

Use Node.js 22.12 or newer. Extract `opencomputer-engine-source.tar.gz`, then in PowerShell:

```powershell
cd local-agent
Copy-Item .env.example .env
# Paste the existing AGENT_SHARED_TOKEN value from Render into .env
npm install
npm run build
npm start
```

The agent prints a six-digit pairing code valid for three minutes. The future desktop UI submits it to `POST /api/pair` and receives an eight-hour session token.

## Frontend API contract

- `GET /health` — public health/configuration status; no secrets returned.
- `POST /api/pair` body `{ "code": "123456" }` — returns `{ token, expiresIn }`.
- `GET /api/status` — requires `Authorization: Bearer <token>`.
- `POST /api/chat` body `{ "messages": [{ "role": "user", "content": "..." }] }` — requires bearer token; returns `{ message: { role, content } }`.

## Safety boundaries

- The browser never receives `GEMINI_API_KEY` or `AGENT_SHARED_TOKEN`.
- The local agent uses an authenticated outbound WebSocket; no inbound port forwarding is required.
- Every mutating desktop action asks for confirmation in the local terminal by default. Screen capture and wait are read-only.
- No arbitrary shell, arbitrary code execution, file deletion, purchase, or message-send tool is exposed.
- The local agent has the same desktop permissions as the Windows user. Do not approve actions you do not recognize.

## Scope and limitations

This is an engine extraction/adaptation, not the original Electron orb UI. It preserves the computer-use loop and core desktop tools while replacing Electron IPC with a Render WebSocket relay. Gemini Live voice calling is not part of OpenComputer's current engine and is not included in this backend yet; it can be added as a separate voice module during frontend integration. Windows native automation still needs an end-to-end test on the target PC. Elevated windows may not be controllable by a non-elevated agent.

Upstream project: https://github.com/andykr1k/OpenComputer (MIT). See `UPSTREAM.md`.
