# REPLIK Desktop Shell (private development build)

This Electron shell loads the existing live Madar/REPLIK workspace and exposes only a narrow, allowlisted bridge to the local REPLIC engine. The engine is started as a child process over stdio IPC; it does not open a local TCP or named-pipe listener.

## Build on Windows 10/11

Requirements: Node.js 22.12+, npm, and Windows PowerShell.

1. In `desktop-engine`, install and build the engine:

   ```powershell
   npm ci
   npm run typecheck
   npm test
   npm run build
   ```

2. In `desktop-engine/desktop-shell`, install the shell dependencies and create the installer:

   ```powershell
   npm install
   npm run dist:win
   ```

3. The installer is written to `desktop-engine/desktop-shell/release/`.

4. On first launch, the app creates a private config at:

   `%APPDATA%/REPLIK Desktop/replic-engine/.env`

   Open that file locally and set `AGENT_SHARED_TOKEN` to the private development token configured for the Render API service. Keep `REPLIC_AUTH_MODE=shared-token-dev`. Never put this token in the website, source control, or a chat message. Restart the app after editing the file.

5. Open Orbit in the app, turn on the desktop engine, and complete pairing if the UI asks. Tool actions still use the engine's native local approval dialogs.

## Important

- This package is a **private engineering-preview build**. The backend still uses the shared development token. Do not distribute this installer or embed the token in it.
- The app loads `https://rjrbyjtj-creator.github.io/Madar-F/ai-preview/`; it requires an internet connection and a current GitHub Pages deployment.
- Browser and desktop actions are controlled on the Windows machine running this app. A normal browser tab opened outside this Electron app does not have access to the local stdio bridge.
- Screen capture is on demand. Sensitive actions still require local confirmation; the tool toggles in Settings can disable tools but cannot bypass approval.
