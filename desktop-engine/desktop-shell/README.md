# REPLIK Desktop (private engineering preview)

This is the standalone Windows desktop UI for REPLIK. It does **not** load the Madar website. The Orbit button, chat, tool-permission tab, pairing UI, and engine status all communicate with the local engine through the parent-owned stdio IPC bridge.

## Build on Windows 10/11

Requirements: Node.js 22.12+, npm, and Windows PowerShell.

1. Open PowerShell in `desktop-engine`:

   ```powershell
   npm ci
   npm run typecheck
   npm test
   npm run build
   ```

2. Build the Windows installer:

   ```powershell
   cd desktop-shell
   npm install
   npm run dist:win
   ```

3. Installer output:

   `desktop-engine/desktop-shell/release/REPLIK-Desktop-0.2.0-Setup.exe`

## First launch

The app creates a private configuration file at:

`%APPDATA%/REPLIK Desktop/replic-engine/.env`

Open that file locally and set `AGENT_SHARED_TOKEN` to the private development token configured for the Render API service. Keep `REPLIC_AUTH_MODE=shared-token-dev`. Never put this token in the UI, website, source control, installer, or a chat message. Restart REPLIK after editing the file.

Open Orbit, turn on the engine, and complete the six-digit pairing step if requested. The Settings tab lists the 12 registered desktop tools. Their switches update the engine registry through IPC; disabled tools are rejected by the dispatcher. Sensitive mouse/keyboard/browser actions still require the engine's local approval dialog.

## IPC and security

- The UI uses Electron context isolation and a small preload API; renderer code has no Node integration.
- The engine is spawned as a child process and controlled over stdin/stdout JSON-lines IPC. No TCP port or web bridge is opened.
- The engine process receives a limited OS environment allowlist; its private token is read from the per-user `.env`.
- The engine protects the parent desktop UI process from model-directed input.
- Screen capture is on-demand. Sensitive actions continue to require local confirmation.
- This is a private engineering-preview package using the current shared development-token adapter. Do not distribute it. Production distribution requires backend-issued, per-device revocable credentials.

## Validation status

Source wiring is in place, but the installer has not been built or run on the target Windows PC from this environment. The first real Windows launch, pairing, screen permissions, and browser-control acceptance test remain to be completed.
