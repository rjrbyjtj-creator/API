# Gemini Live API integration contract

The Render backend now provides the server-side half of Persian Gemini Live over WebRTC. The desktop frontend is still a separate deliverable.

## Required flow

1. Pair the frontend with the six-digit code printed by the running Windows local agent:
   `POST /api/pair` with `{ "code": "123456" }`.
2. Store the returned session token in the desktop app's secure local storage. Send it as `Authorization: Bearer <token>` on every protected request.
3. Check `GET /api/status` and wait for both `connected: true` and `ready: true`.
4. Create a Live session with `POST /api/live/session`. It returns:
   `{ interactionId, authToken, expiresAt, model, language, transport }`.
5. In the browser/desktop renderer, use the official `@google/genai` SDK and `InteractionWebRTCTransport` to connect using the returned interaction ID and ephemeral token. Request microphone access with echo cancellation, noise suppression, and automatic gain control.
6. When Gemini emits a declared desktop function call, send `{ id, name, args }` to `POST /api/live/tool`. Return the API response as the matching function result to the Live session.
7. On hang-up, close the WebRTC media tracks and call the SDK session's completion method so the Live interaction ends cleanly.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/pair` | Exchange the local agent's one-time pairing code for an app session |
| GET | `/api/status` | Check local-agent connection and readiness |
| POST | `/api/chat` | Existing text chat and computer-use agent |
| POST | `/api/live/session` | Mint a Live interaction and short-lived token |
| POST | `/api/live/tool` | Run one declared desktop tool through the local agent |

## Important details

- The Live model defaults to `gemini-live-1`, which is the better default for multilingual conversation. The duplex model is not selected by default because its language behavior is more English-oriented.
- The Live route uses Persian locale `fa-IR` and voice `Fola` by default.
- Gemini Live requires a Gemini API key with Live API access; the current official example documents a paid-tier requirement.
- Never put the permanent Gemini key or agent shared token in the frontend.
- The frontend must not bypass local confirmation for actions that change the desktop.
- The Live function bridge does not make the desktop agent available while the Windows process is offline.

## Frontend packages and reference

Use `@google/genai >= 3.7.0` and the official Gemini Live Interactions WebRTC transport. Reference implementation and protocol notes:
https://github.com/google-gemini/gemini-live-api-examples/tree/main/gemini-live-ephemeral-tokens-webrtc
