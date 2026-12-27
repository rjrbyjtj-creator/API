# Changelog

## 0.2.0

Merged with the earlier 0.2.0 hardening checkpoint so both sets of changes are retained. This combined tree includes the in-process safety fixes, child environment allowlist, and the new stdio IPC bridge.

Added
- `EngineFacade`, a pipe-based IPC server and client (`src/integration/`, `src/ipc-main.ts`, `docs/en/IPC.md`).
- Allowlisted environment for child processes (`src/security/child-env.ts`).
- Release of potentially held keys, Unicode input code units and mouse buttons after the desktop helper is killed.
- Repeated corner fail-safe checks during long input operations, plus `finally`-based key/button release on partial failures.
- Cancelled or timed-out mutations report `OUTCOME_UNKNOWN`; callers must inspect the desktop before retrying, including when another read-only request caused the shared helper to be retired.
- Accessible control names and positions with screenshots.
- Corner fail-safe, `cancel` command, microphone recovery.

Fixed
- A click without coordinates landed on the approval dialog's button position.
- An approved click could land in a window that appeared while the dialog was open.
- Ending a call left its approval dialog able to run the action.

Changed
- Password fields, REPLIC's own windows and the UI process that started the engine are refused.
- Programs started by the engine (browser, helper) no longer inherit the user's other environment variables.
