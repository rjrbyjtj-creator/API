# Architecture decisions

Upstream details are in [`docs/REFERENCE_PROJECT_ANALYSIS.md`](docs/REFERENCE_PROJECT_ANALYSIS.md). Every implementation here is original. No third-party source was copied and no dependency was added.

Fixed constraints:
- The backend declares the tools (`tests/fixtures/backend-tools.json`), so no tool or parameter was added or renamed.
- The wire protocol is unchanged.
- The permission levels and the local native approval dialog are unchanged.

Test files: **X** = `tests/unit/hardening.test.ts`, **I** = `tests/unit/ipc.test.ts` and `tests/integration/ipc-process.test.ts`, **S** = `tests/unit/target-safety.test.ts`, **M** = `tests/unit/media-host.test.ts`, **E** = `tests/integration/engine.test.ts`, **H** = `tests/integration/windows-helper.test.ts`.

## 1. Fix the target when planning, re-check it after approval

- **Problem:** A click without coordinates used the pointer position at execution time, which was on the dialog's "Allow" button. A new window could also cover any approved target while the dialog was open.
- **Inspired by:** Kaizumi `approval.py`, where an approval is valid only for the fingerprinted call that was asked about.
- **Learned:** Consent is for a specific thing, so execution must prove it is still that thing.
- **Implementation:** The pointer is read while planning and passed as an explicit point. `PreparedAction.confirmTarget()` runs after approval and compares the window handle and, when known, the control's type and name.
- **Differs:** Kaizumi binds to the call's arguments. REPLIC binds to what is on screen at those arguments.
- **Alternatives:** Re-asking automatically (can loop); comparing screenshots (fails on any animation).
- **Residual risk:** A very small window between the check and the input remains.
- **Tested:** S, pointer moved during approval; window and control swapped during approval.

## 2. List accessible controls with each screenshot

- **Problem:** The model estimated click positions from pixels alone.
- **Inspired by:** Mark-LVIII `core/screenview.py`.
- **Learned:** The accessibility tree supplies names and exact rectangles; it must be time-bounded because apps can be slow or expose nothing.
- **Implementation:** Breadth-first walk of the front window in the helper (1.2 s budget, 80 controls, no values read). `ScreenEngine` converts centres to the image's 0..1000 grid and appends at most 2,500 characters to the tool result, labelled as untrusted screen text.
- **Why it fits:** It travels in the existing text field, under the existing screen permission. No backend change.
- **Differs:** No separate view model, element ids, OCR fallback or per-OS scanners. The model still clicks by coordinates.
- **Alternatives:** A `click_element` tool (needs a backend change); OCR (new dependency).
- **Cost:** Extra time per screenshot and more text per turn. `REPLIC_UI_ELEMENTS=off` disables it.
- **Tested:** S, coordinates round-trip into the control; hostile names flattened; failure never fails a capture. H (stand-ins), walk order and filtering.

## 3. Refuse password fields and REPLIC's own windows

- **Problem:** Nothing stopped typing or pasting into a password field, or clicking REPLIC's Live window.
- **Inspired by:** Mark-LVIII `core/screenact.py` `_resolve`, `_lands_on_self`, `_place`.
- **Learned:** Cheap local checks catch failures that no prompt reliably prevents.
- **Implementation:** Focused control is checked before and after approval, and again after any Tab or Enter inside typed text. In a password field only navigation keys are allowed. Own windows are matched by process and title, and the UI that started the engine by process id. The helper verifies the pointer arrived before pressing.
- **Differs:** Based on the live focused control, not a previously scanned element list.
- **Limit:** Depends on the app reporting `IsPassword`. If the control cannot be read, the dialog says so and the user decides.
- **Tested:** S, typing, paste, backspace, Tab-into-password, own windows. H (stand-ins), landing check.

## 4. Corner fail-safe

- **Problem:** `panic` needs the console, which is hard to reach while the pointer and focus are being driven.
- **Inspired by:** The pyautogui fail-safe that Mark-LVIII (`core/screenact.py`) and Kaizumi (`actions/computer_control.py`) enable.
- **Implementation:** Before each input operation the helper checks for the pointer at any monitor's top-left corner and returns `REPLIC_FAILSAFE`. The dispatcher maps it to `USER_ABORT`, cancels queued work and revokes grants. REPLIC's own moves are nudged off corners.
- **Alternatives:** A global hotkey (needs a message loop or a second process).
- **Limit:** Checked before an operation, and between typing blocks; not during a drag (about 0.3 s).
- **Tested:** S, queue cancelled and grants revoked. H (stand-ins), corner detection and nudge.

## 5. Make cancellation reach running work

- **Problem:** Typing could not be stopped once started. Ending a call left its approval dialog open, and approving it still acted. There was no way to cancel a chat short of `panic`.
- **Inspired by:** OpenComputer's single abortable chat (`src/main/ipc.ts`); Kaizumi's `cancel_flag` checked between steps.
- **Implementation:** Text is sent in blocks of at most 32 characters with a cancellation check between them, and errors report how much was typed. A closing call and the new `cancel` command cancel pending operations. Shutdown waits up to 3 s for a running input operation before disposing the helper.
- **Implementation detail:** If a helper must be killed, `HelperProcess` starts a fresh helper and sends a release-only request for any possibly held mouse buttons or keys. The action outcome remains uncertain; callers must inspect the desktop before retrying.
- **Trade-off:** The protocol does not say who asked for a tool. When a call ends and no local chat is running, **all** pending desktop operations are cancelled, including any from another paired client.
- **Tested:** S, partial typing and surrogate pairs. E, real HTTP and WebSocket: end of call and chat cancel both cancel a waiting approval.

## 6. Stop asking after two refusals

- **Problem:** A model can re-request a denied action and wear the user down.
- **Inspired by:** Kaizumi `agent/loop_guard.py`.
- **Implementation:** After two refusals of the identical call, it is denied without a dialog for 60 s. A new chat message clears this.
- **Differs:** Counts refusals, not calls, so repeated arrow keys or "Next" buttons are never blocked. One accidental "No" still gets a second chance.
- **Alternatives:** Kaizumi's identical-call and ping-pong limits (false positives here, and every sensitive action already needs approval).
- **Tested:** S.

## 7. Claim only that input was sent

- **Problem:** "left_click completed." suggested the intended effect happened.
- **Inspired by:** Mark-LVIII `core/outcome.py`.
- **Implementation:** Results say the input was sent and not verified, and ask the model to check the screenshot. Window and control names go to the local dialog only, so nothing about an unshared screen reaches the model.
- **Differs:** No new result schema, because the protocol carries `ok` and text.
- **Tested:** S, including the no-leak assertion.

## 8. Survive microphone loss; close on terminal status

- **Problem:** Unplugging the microphone left a silent call. A `failed` or `budget_exceeded` status left the microphone open.
- **Inspired by:** Mark-LVIII `_on_audio_device_change`, which rebuilds the session and keeps context.
- **Implementation:** On track `ended`, open the current default device, detach, and let the existing reconnect loop reconnect the same interaction. Mute is preserved.
- **Alternatives:** Ending the call (simpler, loses the conversation).
- **Not covered:** Switching when the default device changes but the old one keeps working.
- **Tested:** M, the real page script with a fake browser and SDK.

## 9. A facade and pipe-based IPC for the desktop UI

- **Problem:** The only host was a console. A UI had no defined, safe way to drive the engine.
- **Inspired by:** OpenComputer's narrow bridge (`src/preload/preload.cts`, sender check in `src/main/ipc.ts`).
- **Implementation:** `EngineFacade` is the whole UI surface and has no approve method. `ipc-server.ts` exposes an explicit method allowlist with exact parameter checks as JSON lines on stdin/stdout. The parent's windows are protected from the model, because that UI shows the grant buttons.
- **Differs:** Independent of any UI framework; a separate process, not Electron IPC.
- **Alternatives:** Loopback WebSocket (reachable by other local processes and web pages, needs token handling); named pipe (needs a token and access control that Node does not expose directly).
- **Limit:** The UI has to start the engine; it cannot attach to a running one.
- **Tested:** I, including a real child process against a local fake backend.

## 10. Allowlisted environment for child processes

- **Problem:** Only `AGENT_SHARED_TOKEN` was removed; every other secret in the user's environment reached the helper, the browser and programs they started.
- **Implementation:** `childEnv()` passes a fixed set of system variables, compared case-insensitively.
- **Alternatives:** A denylist (misses whatever nobody thought of).
- **Trade-off:** A program opened through `open_url` sees only these variables.
- **Tested:** X; PowerShell 7 starts under it (H). Windows PowerShell 5.1 and Edge under it are **not** verified.

## 11. Release inputs after killing the helper

- **Problem:** A timeout or shutdown kills PowerShell, so its `finally` blocks do not run and a button or modifier can stay pressed.
- **Implementation:** If an input operation was pending, a fresh helper receives `release`, which sends an up event only for what Windows reports as down.
- **Alternatives:** Unconditional up events (a stray right-button release opens a context menu).
- **Limit:** A key the user is physically holding at that moment is released too. Nothing runs if the whole Node process is force-killed.
- **Tested:** X, with a stuck fake helper; H (stand-ins), only held inputs are released.

## Verification status

Verified on Linux with Node: build, typecheck, unit and integration tests. The helper was parsed, loaded and protocol-tested on PowerShell 7.4; its new logic ran against stand-in Windows types.

**Not verified:** Windows PowerShell 5.1, real UI Automation, real input, real Edge audio, the real backend and Gemini. `.github/workflows/ci.yml` runs the read-only Windows checks but has not been run yet.

Known limits not addressed: terminals inside editors are not recognised by the process-name rules; cancelling a chat does not guarantee the backend stops its own loop.


## Retained decisions from the earlier 0.2.0 checkpoint

- The engine remains headless; privileged logic stays in `ReplicEngine`, with a typed facade and an explicit IPC boundary rather than UI rendering in the engine.
- Tool requests remain a fixed backend-declared allowlist, schema-validated and locally approved before mutation.
- Normalized screen coordinates map the 0..1000 grid to exact pixel endpoints using the attributed MIT helper in `src/screen/coordinates.ts`.
- The browser media host remains isolated from the privileged engine and served only over loopback.
- Child processes receive an explicit allowlist of OS environment variables; application secrets and proxy credentials are not inherited.
- The current backend uses a shared token, so configuration requires the explicit `REPLIC_AUTH_MODE=shared-token-dev` switch. This is private-development compatibility, not production per-device authentication.
