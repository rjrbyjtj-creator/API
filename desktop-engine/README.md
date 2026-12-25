# Madar Desktop Engine

A Windows-first, local desktop runtime for the Madar assistant. The engine keeps computer I/O on the user's PC and uses the existing Madar API on Render as its authenticated control plane.

> **Status: preview / supervised testing only.** This repository is a clean, independently organized integration project. It is not yet a signed desktop installer, and it has not completed an end-to-end test on the target Windows PC.

## Architecture

```text
Madar Desktop UI (not included here)
        | HTTPS: pair / status / chat / Live session
        v
Existing Madar API on Render
        | authenticated outbound WSS (/agent)
        v
Madar Local Agent (this project, Windows)
        +-- screen capture (read-only)
        +-- mouse / keyboard (approval required)
        +-- URL opening (approval required; HTTP/S only)
```

Render never captures or controls the Windows desktop. The local agent opens no inbound listener and reconnects outbound to the API. The permanent Gemini key stays on Render. The agent shared token is kept in a local `.env` file and must never be committed.

## Current tool boundary

| Tool | Permission |
|---|---|
| `view_screen`, `view_region`, `wait` | Read-only |
| `move_mouse`, `left_click`, `right_click`, `double_click`, `drag`, `scroll` | Ask first |
| `type_text`, `press_key`, `open_url` | Ask first |

There is deliberately no arbitrary shell, code execution, file deletion, purchase, message sending, or unrestricted filesystem tool. Page text and screenshots are untrusted data, not instructions.

## Requirements

- Windows 10/11 (primary display; elevated windows may not be controllable)
- Node.js 22.12+ and npm 10+
- Existing Render API service configured with `AGENT_SHARED_TOKEN`
- A local copy of that same token, stored only in `local-agent/.env`

## Quick start (Windows PowerShell)

```powershell
cd desktop-engine/local-agent
Copy-Item .env.example .env
notepad .env
npm install
npm run build
npm start
```

Set `BACKEND_URL` to the existing Render API base URL and paste the existing `AGENT_SHARED_TOKEN` into `.env`. Do not paste tokens into chat, source files, screenshots, or GitHub.

When connected, the agent prints a six-digit pairing code. It expires after three minutes. The desktop UI will exchange it through `POST /api/pair` and store the returned session token in OS-protected local storage.

## Local permissions

- Every action that changes the desktop requires an explicit `y` confirmation in the local agent terminal. Press Enter or any other answer to deny.
- Screen capture is initiated only in response to a user-requested assistant operation; there is no background recording loop.
- Stop the agent with `Ctrl+C` at any time.
- The process runs with the same Windows permissions as the signed-in user. Do not run it elevated unless a specific, understood use case requires it.

## Commands

```powershell
npm run build
npm test
npm start
npm run dev
```

## Configuration

See `local-agent/.env.example`. The agent needs only `BACKEND_URL` and `AGENT_SHARED_TOKEN`. Turso variables belong to the separate data-store integration and are not needed for desktop control.

## Integration contract

The local agent uses the existing API's `/agent` WebSocket protocol:

- Server -> agent: `pair.code`, `tool.execute`
- Agent -> server: `agent.status`, `tool.result`

The desktop UI uses the existing HTTPS routes documented in the API repository: `/api/pair`, `/api/status`, `/api/chat`, and `/api/live/session`. The UI is intentionally kept separate from this runtime so voice-call state, orb animation, and panel visibility can remain independent.

## Security and release checklist

- [ ] Confirm `AGENT_SHARED_TOKEN` is present in Render without exposing its value.
- [ ] Pair a Windows agent and verify `/api/status` reports connected and ready.
- [ ] Confirm each mutating action is denied by default and runs only after local approval.
- [ ] Verify screenshot payloads remain within the WebSocket limit.
- [ ] Test reconnect, cancellation via process exit, and disconnect behavior.
- [ ] Complete Persian Gemini Live microphone/WebRTC tests in the desktop UI.
- [ ] Test on the target Windows PC; then create a signed installer if needed.

## Upstream acknowledgements

The desktop interaction model is informed by OpenComputer (MIT) and the separation/dispatcher patterns of Kaizumi (MIT). This project does not include the Mark-LVIII source; its CC BY-NC license is not suitable for assuming unrestricted redistribution or commercial use. See [NOTICE.md](NOTICE.md).

## License

Original integration glue is provided under MIT; see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).