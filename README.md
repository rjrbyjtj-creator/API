# OpenComputer Engine — Render + Windows Local Agent

A TypeScript extraction/adaptation of the OpenComputer computer-use engine, separated from its Electron UI.

## Layout

- `backend/` — Node/TypeScript API deployed on the existing Render service. Holds the Gemini key, pairs the frontend, runs the multimodal tool loop, and relays desktop actions over WebSocket.
- `local-agent/` — Windows process that captures the screen and performs approved mouse/keyboard actions. It connects outbound to Render