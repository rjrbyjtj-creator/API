# REPLIC 0.2.0 — merged checkpoint status

## Included

- The earlier 0.2.0 hardening checkpoint: normalized multi-monitor coordinates, screen-region validation, local permission gate for UI screenshots, child-process environment allowlist, explicit private-development auth mode, live credential expiry handling and the associated tests/docs.
- Claude's later additions: stdio IPC server/client, IPC entry point, bounded method allowlist, accessible UI Automation control names, target revalidation after approval, password-field and own-window protection, corner fail-safe, cancellation propagation, release-only cleanup after helper retirement, microphone replacement and interaction terminal-state handling.
- The old checkpoint files were retained rather than replaced. `CHANGELOG.md` and `ARCHITECTURE_DECISIONS.md` describe the combined design.

## Validation actually performed in this environment

- Archive integrity: source ZIP passed ZIP integrity check.
- Merge: source tree contains no Git conflict markers.
- TypeScript: root and web projects passed a local type-check using the globally available TypeScript compiler and temporary declaration stubs for unavailable third-party packages. This is not a substitute for checking against the exact locked dependency versions.
- Unit tests: 57 selected tests passed. Seven other unit tests were not run because the real `ws` and `esbuild` packages were unavailable in this environment.
- Integration tests: the event-contract test passed. Six other integration tests were not run because the real WebSocket package and PowerShell runtime were unavailable.
- Media-host behavior: microphone replacement, mute preservation, shutdown cleanup and terminal interaction-status cleanup were manually simulated in a VM harness; this is not a real browser/WebRTC test.
- `npm ci` did not complete in this environment; therefore the official `npm test`, `npm run test:integration` and full package build have not been verified here.

## Still unverified

- GitHub Actions has been configured for Windows and Ubuntu but has not yet been observed running green.
- No real Windows 10/11 desktop test has been performed. Physical click, type, drag, corner fail-safe, pointer positioning, accessibility tree, DPI and multi-monitor behavior remain unverified.
- The microphone recovery and Gemini WebRTC flow have not been tested against a real microphone, browser and Live session.
- The new stdio IPC has not yet been connected to the actual frontend. It is a parent-owned stdin/stdout pipe, not a named pipe or TCP listener.
- Pairing, status, chat and Live have not been revalidated against the deployed backend in this checkpoint.
- The backend still uses `AGENT_SHARED_TOKEN`; this is private-development compatibility only. Per-device revocable authentication remains backend work.
- No GitHub commit/PR has been created from this merged working tree yet.
- No Render or production backend changes were made.

## Required next steps

1. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run test:integration` and `npm run build` in GitHub Actions with the locked dependencies.
2. Resolve any CI errors and observe successful Windows and Ubuntu runs.
3. Connect the actual UI through `EngineClient` from its privileged main process; expose only narrow renderer-facing methods and validate the renderer sender.
4. With explicit user authorization, perform the manual Windows acceptance list in `docs/TESTING.md`.
5. Validate the backend contract and real Live credentials without exposing shared or ephemeral secrets to the renderer.
6. Implement per-device, revocable authentication before any public distribution.

**Status:** merged engineering preview. The IPC bridge is now implemented in source, but the project is not yet certified for production or real Windows use.
