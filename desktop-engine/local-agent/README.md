# Madar Local Agent

The Windows process that performs explicitly approved desktop actions for the Madar assistant.

## Setup

```powershell
Copy-Item .env.example .env
notepad .env
npm install
npm run build
npm start
```

Set `BACKEND_URL` to the Render API base URL and `AGENT_SHARED_TOKEN` to the existing secret from Render. Never commit `.env`.

## Runtime behavior

- Opens one outbound authenticated WebSocket to `wss://<api-host>/agent`.
- Prints a short-lived six-digit pairing code after connection.
- Sends a fresh screenshot only when requested by the API tool loop.
- Requires a local terminal approval before any action that changes the desktop.
- Restricts URL opening to `http:` and `https:` and uses fixed OS launch commands (no shell interpolation).
- Reconnects with bounded exponential backoff after network loss.
- Exposes no local HTTP server and no arbitrary shell or code execution tool.

## Troubleshooting

- **401 / connection rejected:** confirm the local token exactly matches the Render `AGENT_SHARED_TOKEN`; do not print or share it.
- **No pairing code:** check the API health endpoint and Render logs for the agent connection state.
- **Input does not affect an app:** elevated Windows applications may require a matching privilege level; do not run elevated by default.
- **Screenshot permission/error:** ensure the current Windows desktop session is unlocked and accessible.