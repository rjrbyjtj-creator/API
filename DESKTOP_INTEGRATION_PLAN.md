# Desktop Assistant Integration Plan

This document defines the backend/desktop boundary for the Persian Gemini desktop assistant. It is a planning contract for desktop UI integration; it does not claim that untested end-to-end paths are complete.

## Reference projects

- Kaizumi (MIT): live voice, one dispatcher for voice/text tool calls, local screen capture and vision, conservative risk classification and approval, modular Windows tools. Reimplement useful patterns in our TypeScript engine rather than copying the Python app wholesale.
- JARVIS Mark-LVIII: reference only for separating screen perception from screen actuation, app/browser modules, and secret-handling concepts. Its repository declares no standard open-source license, so do not copy its source code or redistribute its implementation. Reimplement independently.
- OpenComputer (MIT): current engine base; Electron/main-process privilege boundary, typed IPC, screenshot/agent loop, normalized visual coordinates, approval broker, cancellation, and post-action verification.

## First usable release scope

1. Persian two-way Gemini Live conversation.
2. Screen capture and asking Gemini what is visible.
3. Mouse movement, click, double-click, scroll, drag, keyboard shortcuts, and Unicode text entry.
4. Launch/focus ordinary desktop applications.
5. Open and operate a browser for user-requested navigation and page interaction.
6. A bounded multi-step tool loop that checks the screen after actions and reports failures honestly.

Do not add camera recognition, face recognition, biometric identity, background surveillance, smart-home, Telegram, or unrelated integrations to this first release.

## Runtime architecture

- Render backend: pairing/authentication, short-lived Gemini Live token creation, API-key verification/storage lookup, tool-call authorization, and status endpoints. Render must never capture the Windows desktop or synthesize local input.
- Windows desktop runtime: owns microphone/speaker devices, screen capture, accessibility inspection, mouse/keyboard input, app/window control, browser automation, and local confirmation UI. It connects outbound to Render; no inbound port forwarding.
- Desktop UI: presentation only. It calls a narrow typed bridge and never receives the permanent Gemini key or the agent shared secret.
- Gemini Live: voice conversation and tool selection. Desktop tool calls execute only on the local runtime and return with the same call ID.

Keep the Live audio lifecycle independent from orb/animation/UI lifecycle. Starting, muting, interrupting, and ending a Live session must not depend on visual animation state.

## API-key onboarding — required design, not yet implemented

The current deployment has one GEMINI_API_KEY environment variable and no Render Postgres database. It does not yet provide a per-install key onboarding endpoint or database-backed credential storage.

Target flow:
1. Desktop setup screen asks the user to paste a Gemini API key into a password-style field and explains that the key is used for Gemini Live.
2. Desktop app sends the key only over HTTPS to an authenticated setup endpoint.
3. Backend validates the key with a minimal Gemini request; it never logs or returns the key.
4. Backend encrypts the key with AES-256-GCM using a separate master encryption key stored only as a Render environment variable. Store ciphertext, nonce, authentication tag, key version, install/user identifier, and timestamps in Postgres. Never store plaintext.
5. Backend uses the decrypted key only server-side when creating Gemini Live interactions and ephemeral tokens. The permanent key is never sent back to the renderer.
6. Setup screen shows only a masked suffix and connection status; allow replace/revoke.
7. If validation fails, do not persist the key. If database/encryption is unavailable, fail closed and explain setup is incomplete.

A database must be provisioned and connected before this flow can be implemented. There is currently no Postgres instance in this workspace. Render's free Postgres expires after 30 days; paid Postgres currently starts at $6/month plus storage. Do not create or upgrade a paid resource without the account owner's explicit cost approval.

## Desktop UI contract

### Setup
- Gemini API key password input (never prefilled from server).
- Test and save action with progress, success, and error states.
- Explain that the permanent key stays on the backend and is never exposed to the page/renderer.
- Permissions checklist for microphone, speaker, screen capture, accessibility/UI automation, and keyboard/mouse control.
- Separate permission status for each capability; clicking Continue must not imply that permission was granted.

### Pairing and connection
- Show the one-time six-digit pairing code from the local runtime.
- Pair with POST /api/pair using a code field.
- Store the returned session token in OS-protected local storage (Windows DPAPI/Credential Manager where available).
- Send Authorization: Bearer session-token on protected API calls.
- Poll GET /api/status until the local agent is connected and ready.
- Show backend, Gemini, local-agent, microphone, and speaker status separately.

### Live voice
- Start with POST /api/live/session; use returned interactionId, short-lived authToken, and transport.
- Connect with @google/genai version 3.7.0 or newer and the official Gemini Live WebRTC transport.
- Request microphone permission only after an explicit user action; configure echo cancellation, noise suppression, and automatic gain control.
- Support mute, unmute, interrupt, reconnect, and hang-up.
- On hang-up, close media tracks and complete the Live interaction.
- Live audio state must be independent of orb animation and panel visibility.

### Tool execution and confirmation
- When Gemini issues a declared tool call, POST its id, name, and args to /api/live/tool.
- Match the returned tool result to the original call ID.
- Read-only actions (screen inspection/status) may run without confirmation.
- Mutating actions (click/type/drag/launch app/browser navigation/file changes) require visible local confirmation by default. The user can cancel a running task at any time.
- Show the exact proposed action in plain language before approval.
- Do not interpret ambiguous voice responses as approval. Only a clear, unambiguous confirmation approves the exact pending action.
- Do not silently grant all permissions by default.

## Initial tool categories

Implement and test the minimum useful tools first:
- view_screen: screenshot plus active window/app metadata.
- inspect_ui: accessibility tree for the active window, with OCR/vision fallback when accessibility data is unavailable.
- launch_app, focus_window, list_windows.
- click, double_click, right_click, scroll, drag.
- type_text (Unicode-safe), press_key, hotkey.
- browser_open, browser_navigate, browser_click, browser_type, browser_scroll, browser_read_page.
- wait_for_ui and verify_screen.

Keep perception and actuation separate. Prefer named accessibility elements and exact bounds over guessed coordinates; use screenshot coordinates only as a clearly identified fallback. Normalize coordinate frames and account for Windows DPI scaling. After each action, take a fresh observation before claiming success.

Do not expose arbitrary shell/code execution as a general Gemini tool. Add narrowly scoped, validated operations instead.

## Required acceptance tests

1. Pairing succeeds; invalid/expired codes fail.
2. Gemini key validation succeeds/fails correctly; no key appears in logs, responses, browser storage, or UI diagnostics.
3. Live session starts, audio is heard in both directions, Persian input/output works, and hang-up releases the microphone.
4. Assistant inspects the current screen and describes it accurately.
5. It opens a harmless app, focuses it, types Unicode text into a test field, and verifies the result.
6. It opens a browser and navigates to a user-specified harmless page; page content is treated as untrusted data.
7. Click/type/launch actions wait for local approval; deny, timeout, and cancellation prevent execution.
8. Agent disconnect/reconnect, Render cold start, expired token, microphone denial, and API quota errors produce honest recoverable states.
9. Live voice can start/stop while the orb/panel animates, without shared-state races.
10. Windows 10/11 tests run on the actual target PC. A successful Render health check is not an end-to-end test.

## Current verified state

- Existing Render service: https://api-i81g.onrender.com.
- Existing backend routes: /health, /api/pair, /api/status, /api/chat, /api/live/session, /api/live/tool.
- Gemini key and agent auth are configured in Render environment variables.
- No Postgres database is currently attached to this workspace.
- No Windows local-agent end-to-end test or real Gemini Live audio test has been completed.
- The desktop microphone/WebRTC frontend is not part of this repository yet.

## Licensing and attribution

- OpenComputer is MIT-licensed; preserve its copyright and license notices for any reused/adapted code.
- Kaizumi is MIT-licensed; preserve its copyright and license notices for any reused/adapted code.
- Mark-LVIII is a reference for independently reimplementing architectural ideas only; do not copy its source unless its rights holder provides a compatible license.
