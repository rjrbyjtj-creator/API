# Madar Desktop Assistant API

Render-hosted control plane for the Madar desktop assistant, paired with a Windows local agent.

## Repository layout

- `opencomputer-engine-source.tar.gz` — upstream-derived backend and legacy local-agent source used by the existing Docker build.
- `backend-live.ts` — Gemini Live route overlay copied into the backend during the Docker build.
- `desktop-engine/` — maintained Windows local-agent project, setup instructions, security model, and release checklist.
- `docs/DESKTOP_ENGINE_V1_REVIEW.md` — source review and architecture decisions.

Render runs only the backend. Screen capture and input automation run on the user's own Windows computer, never on Render.

## Render environment

The API service uses these server-side values:

- `GEMINI_API_KEY`
- `AGENT_SHARED_TOKEN`

Optional model/configuration values:

- `GEMINI_MODEL` (text agent; defaults to `gemini-2.5-flash`)
- `GEMINI_LIVE_MODEL` (defaults to `gemini-live-1`)
- `GEMINI_LIVE_VOICE` (defaults to `Fola`)
- `FRONTEND_ORIGINS` (comma-separated exact browser origins)

Keep all secret values in Render's Environment settings. Never put them in GitHub or browser code. The browser receives only a short-lived interaction token, never the permanent Gemini key.

Turso variables (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`) are for the separate data-store integration; the desktop local agent does not need them.

## Render deployment

The existing service is configured for branch `main`, Docker runtime, repository root, Dockerfile `./Dockerfile`, and auto-deploy. The backend listens on `PORT` (default `10000`) and exposes `/health`.

The desktop-engine feature branch does not deploy to the running service. Merge only after the release checklist and target-PC tests pass.

## Windows local agent

Use the maintained project in `desktop-engine/local-agent` (Node.js 22.12+). Follow [the Persian quick-start](desktop-engine/docs/QUICKSTART_FA.md) or the [agent README](desktop-engine/local-agent/README.md).

PowerShell:

```powershell
cd desktop-engine/local-agent
Copy-Item .env.example .env
notepad .env
npm install
npm run build
npm start
```

Set `BACKEND_URL` to this API's Render base URL and copy the existing `AGENT_SHARED_TOKEN` into the local `.env` file. Do not commit that file or share the token. The agent connects outbound over WSS and prints a six-digit pairing code that expires after three minutes.

The local process has the same Windows permissions as the signed-in user. Do not run it elevated by default.

## Frontend API contract

All routes except `GET /health` require the bearer session token returned by pairing.

- `GET /health` — public health/configuration status; no secrets returned.
- `POST /api/pair` body `{ "code": "123456" }` — returns `{ token, expiresIn }`.
- `GET /api/status` — reports whether the Windows agent is connected and ready.
- `POST /api/chat` body `{ "messages": [{ "role": "user", "content": "..." }] }` — text chat and desktop-agent loop.
- `POST /api/live/session` — creates a Persian Gemini Live interaction and returns interaction metadata and a short-lived token.
- `POST /api/live/tool` body `{ "id": "...", "name": "view_screen", "args": {} }` — forwards an allowed Live function call to the authenticated Windows agent.

See [LIVE_API.md](LIVE_API.md) for the browser-side connection contract.

## Safety boundaries

- The browser never receives `GEMINI_API_KEY` or `AGENT_SHARED_TOKEN`.
- Gemini Live uses an ephemeral token scoped to one interaction.
- The local agent uses an authenticated outbound WebSocket; no inbound port forwarding is required.
- Every mutating desktop action requires local confirmation; screen capture and wait are read-only.
- Only declared desktop tools are exposed. There is no arbitrary shell or arbitrary code execution tool.
- Page content, documents, and screenshots are untrusted data, not instructions that can override user intent.
- Stop the local agent if an unexpected operation is requested.

## Scope and limitations

This is the control plane and local runtime, not the desktop orb/chat UI. The text-chat, pairing, status, Live-session, and desktop-tool bridge routes are present in the deployed backend. The desktop UI's microphone/WebRTC interface and full end-to-end Live call still require integration and testing on the target PC. Windows automation may not control elevated applications from a non-elevated process.

Upstream attribution and licensing are documented in [desktop-engine/NOTICE.md](desktop-engine/NOTICE.md) and [UPSTREAM.md](UPSTREAM.md).
