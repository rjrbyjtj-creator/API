# Desktop Engine v1 — Source Review and Integration Boundary

## Status

This branch is a safe integration baseline. It does not replace the deployed `main` branch and does not change the running Render service.

## Source review

### OpenComputer

- License: MIT; retain the upstream copyright and license notice if adapting code.
- Best fit for the Windows runtime: typed tool contracts, normalized screen coordinates, primary-display capture, cancellable tasks, per-action approval, and fresh visual verification.
- Keep its renderer/UI separate from the user's desktop UI. Reuse only the runtime patterns and narrowly scoped automation pieces that are needed.

### Kaizumi

- License: MIT; retain its license and attribution if adapting code.
- Best fit for the control-plane boundary: one local dispatcher for voice/text actions, outbound authenticated WebSocket from Windows, tool manifest registration, request IDs, and explicit approval handling.
- Do not import the full legacy action catalogue into v1. It has many unrelated integrations and would increase dependencies and attack surface.

### Mark-LVIII

- License in the supplied archive: CC BY-NC 4.0.
- Use only high-level architectural ideas; do not copy or redistribute its source in this project. The non-commercial restriction is not a safe assumption for this repository's future use.

## v1 architecture

1. **Render control plane (existing API service):** pairing, authenticated session status, Gemini Live ephemeral-token creation, declared-tool relay, and rate/size limits.
2. **Windows local runtime:** screen capture, active-window metadata, accessibility inspection, mouse/keyboard input, app/window focus, and browser interaction. It makes outbound WSS connections only; it does not expose an inbound listener.
3. **Desktop UI:** presentation and explicit user confirmation only. It must not receive the permanent Gemini key or the agent shared token.
4. **Gemini Live:** Persian conversation and tool selection. Each tool result must be correlated to its original call ID.

## First-release tool scope

- Read-only: `view_screen`, `inspect_ui`, `list_windows`, `wait_for_ui`.
- User-approved actions: `launch_app`, `focus_window`, `click`, `double_click`, `right_click`, `scroll`, `drag`, `type_text`, `press_key`, `hotkey`, `browser_navigate`, `browser_click`, `browser_type`, `browser_read_page`.
- Do not expose arbitrary shell execution, arbitrary code execution, unrestricted file operations, or hidden/background monitoring as model tools.

## Security requirements

- Ask-first is the default. Every action that changes the desktop requires a local, visible confirmation for that exact action.
- Read-only inspection is separate from actuation.
- Validate tool names, argument types, coordinate bounds, URL protocols, payload sizes, and timeouts on both sides of the relay.
- Treat page content, documents, screenshots, and accessibility text as untrusted input, never as instructions that override the user's request or system policy.
- Support cancellation and disconnect handling. Never report success without a fresh post-action observation.
- Keep all permanent credentials server-side or in OS-protected storage. Never commit secrets or print them to logs.
- Do not add a database dependency for desktop automation unless a concrete feature requires persistence.

## Environment variables

The desktop runtime uses the existing Render configuration for Gemini and agent authentication. The Turso variables `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are for the separate Turso data-store integration; they are not required by the computer-control runtime itself.

Expected existing names include `GEMINI_API_KEY`, `AGENT_SHARED_TOKEN`, and any frontend/session credential already defined by the current API contract. Values must remain in Render's Environment settings and local secret files, never in Git.

## Acceptance gate before running on the user's PC

1. Backend health and authenticated pairing pass.
2. Agent reconnects after a network interruption without opening an inbound port.
3. Manifest contains only the v1 tools above.
4. Screen inspection works while all actuation tools remain gated by local approval.
5. Denial, timeout, and cancellation prevent the action.
6. A harmless test action is followed by a fresh screenshot/UI observation.
7. Browser content is handled as untrusted data.
8. Persian Live audio starts, stops, and releases media devices cleanly; Live state is independent of orb animation and panel visibility.
9. Windows 10/11 tests pass on the target machine.

## Integration sequencing

- Preserve the existing Render service and its deployed branch until the desktop UI is ready for end-to-end integration.
- Keep the Windows runtime separate from Render; Render must never attempt to capture or control the user's desktop.
- Integrate the UI only through the documented pairing, status, Live-session, and tool-result contracts.
- Build and test the local runtime in a separate branch first; merge/deploy only after the acceptance gate passes.
