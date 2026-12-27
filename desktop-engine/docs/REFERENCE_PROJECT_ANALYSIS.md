# Reference project analysis

## Method and limits

| Project | Commit read | License | Use in REPLIC |
|---|---|---|---|
| [OpenComputer](https://github.com/andykr1k/OpenComputer) | `db98cee` | MIT | Ideas only |
| [Mark-LVIII](https://github.com/FatihMakes/Mark-LVIII) | `87ae1c6` | CC BY-NC 4.0 | High-level ideas only; no code or assets |
| [Kaizumi](https://github.com/MusayevDoniyor/kaizumi) | `678f88d` | MIT | Ideas only |

All three were cloned and read statically. **None was run**, so behaviour described here comes from source, not observation. OpenComputer's main-process code was read almost completely. Mark-LVIII and Kaizumi are much larger; the modules named below were read in the relevant sections, not line by line. Line numbers refer to the commits above. No upstream code was copied into REPLIC.

The research was done before REPLIC was changed; this document was written up afterwards.

## 1. OpenComputer: architecture

An Electron desktop app in TypeScript.

- **Main process** owns everything privileged: `src/main/ipc.ts` (handlers, one `activeChat` AbortController), `src/main/llm.ts` (model loop), `src/main/automation.ts` (desktop control and approvals), `src/main/store.ts` (settings).
- **Renderer** (`src/renderer/main.ts`) is UI only, behind `src/preload/preload.cts`. `window.ts` sets `contextIsolation`, `sandbox` and no `nodeIntegration`; `main.ts` denies every web permission request.
- **Shared pure logic** (`src/shared/`) holds contracts, coordinate scaling and history compaction.
- **Loop** (`llm.ts`): up to `maxToolSteps` rounds. The model calls tools, `DesktopAutomation.execute` runs them, and only the newest screenshot plus a compact action ledger stay in context.
- **No voice or audio** of any kind in `src/`.

## 2. Mark-LVIII: architecture

A Python application with a PyQt6 interface (`gui/`).

- `main.py`, class `JarvisLive`, owns the Gemini Live session, microphone, speaker, tool calls, reconnection, wake word and push-to-talk. It is about 3,100 lines.
- Tools are modules in `actions/`, discovered and validated by `core/action_loader.py` (`ActionRegistry`, `_validate`).
- `core/screenview.py` builds a view of the screen from the OS accessibility tree (UI Automation on Windows, with macOS, Linux and OCR paths). `core/screenact.py` acts on that view.
- `core/outcome.py` gives tool results three states; `core/confirm.py` gates irreversible actions behind an on-screen button; `core/echo.py` handles the speaker echo tail.

## 3. Kaizumi: architecture

A Python assistant with a Tkinter UI (`ui.py`), a Gemini Live loop (`main.py`) and a Telegram channel (`telegram_bot.py`).

- `safety.py` classifies each call's risk (`classify`, `requires_approval`, `describe`).
- `approval.py` decides whether a high-risk call may run, from the user's own reply.
- `agent/` adds planning and execution (`executor.py`), a priority queue (`task_queue.py`), `loop_guard.py` and `resilience.py`.
- `actions/` holds the tools, including desktop control through pyautogui.

## 4. Important modules

| Concern | OpenComputer | Mark-LVIII | Kaizumi |
|---|---|---|---|
| Model loop | `src/main/llm.ts` | `main.py` `_receive_audio` (1977), `_execute_tool` (1589) | `main.py` `_receive_audio` (2472), `_execute_tool` (1936) |
| Desktop control | `src/main/automation.ts` `DesktopAutomation` (156) | `core/screenact.py` `_resolve` (289), `click` (453) | `actions/computer_control.py` |
| Perception | `capturePrimaryScreen`, `src/shared/coordinates.ts` | `core/screenview.py` `_scan_windows` (987), `changed` (1698) | `_analyze_screen_for_element` (377) |
| Approval | `ApprovalBroker` in `automation.ts` (71) | `core/confirm.py` `request` (97), `resolve` (142) | `approval.py` `ApprovalBroker` (246), `fingerprint` (213) |
| Audio | none | `_listen_audio` (1810), `_play_audio` (2111), `core/echo.py` `EchoGuard` (116) | `_listen_audio` (2423), `_play_audio` (2549) |
| Reliability | `src/shared/context.ts` | `_watch_stall` (1118), `_on_audio_device_change` (1163) | `agent/loop_guard.py`, `agent/resilience.py` |

## 5. Strengths and weaknesses

### OpenComputer

Strengths: small and readable; a hardened Electron boundary; sender validation on IPC; coordinates on a normalized grid with a pure, tested conversion; every action is followed by a verification screenshot; old screenshots are dropped from context.

Weaknesses:
- While an approval is pending, `registerApprovalShortcuts` binds **Enter globally to "approve"**. A user pressing Enter in another application can approve an action unintentionally.
- `press_key` presses and releases modifiers without `try/finally`, so an error between them can leave a modifier held.
- `resolveKey` accepts the Meta/Super key.
- Only the primary display is captured.
- Tests cover `src/shared/` only; desktop automation has none.

### Mark-LVIII

Strengths: the most developed desktop grounding (named controls, not only pixels); guards before clicking (off-screen, disabled, password field, own window, occlusion); a mouse-corner fail-safe; honest `done` / `unverified` / `failed` results; stores and replays the Live session resumption handle (1996–2001 and 1502–1506); rebuilds the session on an audio device change.

Weaknesses:
- `_listen_audio` drops microphone frames while the assistant is speaking, so there is no voice barge-in; interrupting goes through the UI (`interrupt`, 1345).
- `JarvisLive` concentrates many responsibilities in one very large class.
- Tool calls in a turn run serially (2096–2102), and no handling of server-side `tool_call_cancellation` or `interrupted` was found in `main.py`.
- A broad tool surface (files, code, messaging, shell) makes the permission model hard to reason about.
- No test directory and no CI workflow in the repository.
- The non-commercial license rules out code reuse here.

### Kaizumi

Strengths: approval is bound to a fingerprint of the exact tool and arguments, must come from the user's own reply, expires (120 s) and is used once; the model has no "approved" parameter to set; a small, separate loop guard; a real test suite including `tests/test_approval.py` and `tests/test_safety.py`, and a CI workflow.

Weaknesses:
- `_listen_audio` drops microphone frames while the assistant speaks, so the user cannot interrupt by voice.
- `_build_config` requests session resumption but no code reads the returned handle, so a reconnect starts without it.
- `LoopGuard` blocks the third identical call, which also blocks legitimate repeats such as pressing Down three times.
- `agent/executor.py` defines `_run_generated_code` (writes model-written Python to a temp file and runs it). **At this commit nothing calls it.** It is dead code, not a feature.
- Desktop control is coordinate-based, with a model call to locate elements.

## 6. Patterns worth adopting

1. **Accessibility-tree grounding** (Mark-LVIII): give the model named controls with positions.
2. **Approval bound to the exact thing approved** (Kaizumi's call fingerprint), extended to the on-screen target.
3. **Pre-action guards** (Mark-LVIII): password fields, own windows, verified pointer landing.
4. **A physical stop gesture** (pyautogui's corner fail-safe, used by both Python projects).
5. **Claims limited to what is known** (Mark-LVIII outcomes).
6. **A repeat guard** (Kaizumi), narrowed to what REPLIC actually needs.
7. **Recover from audio device loss without losing the conversation** (Mark-LVIII).
8. **A narrow, explicit bridge between UI and privileged code** (OpenComputer).

## 7. Patterns not adopted, and why

| Pattern | Source | Reason |
|---|---|---|
| Global Enter-to-approve | OpenComputer | Accidental approval. REPLIC's dialog defaults to "No". |
| Voice or text approval parsed from the reply | Kaizumi | REPLIC has a local native dialog that the model cannot answer. Speech recognition would weaken it. |
| Mic muting while speaking, echo tail | Kaizumi, Mark-LVIII | REPLIC's WebRTC path has browser echo cancellation and allows barge-in. |
| Generated-code execution, shell and file tools | Mark-LVIII, Kaizumi | Outside REPLIC's fixed, narrow tool set. |
| Plugin or dynamic tool loading | Mark-LVIII | Tools must match the backend's declarations; a contract test enforces it. |
| Local planner, task queue, memory | Kaizumi, Mark-LVIII | The existing backend owns reasoning. |
| `ask_user` tool, `middle_click` | OpenComputer | Each needs a backend tool declaration that is not available here. |
| History and action-ledger compaction | OpenComputer | Model context lives in the backend, not in this engine. |
| pyautogui / nut-js | all three | REPLIC's PowerShell helper has no third-party native code. |
| Wake word, push-to-talk | Mark-LVIII | Needs a local model or a global hook; not justified yet. |

## 8. Desktop control compared

| | OpenComputer | Mark-LVIII | Kaizumi | REPLIC (after this work) |
|---|---|---|---|---|
| Input backend | nut-js | pyautogui and OS APIs | pyautogui | PowerShell + SendInput |
| Targeting | 0–1000 grid on screenshot | named controls, or points | pixels, vision lookup | 0–1000 grid **plus** named controls on that grid |
| Multi-monitor | primary only | per-monitor DPI aware, enumerates monitors | not assessed | selectable monitor, negative origins |
| Before acting | approval | built-in guards, confirm for irreversible | risk approval | policy, guards, approval, **target re-check** |
| User stop | chat cancel | corner fail-safe, interrupt | corner fail-safe, task cancel | panic, cancel, corner fail-safe |

## 9. Audio and voice compared

| | OpenComputer | Mark-LVIII | Kaizumi | REPLIC |
|---|---|---|---|---|
| Transport | none | Live WebSocket, PCM via sounddevice | Live WebSocket, PCM via sounddevice | WebRTC in an Edge window |
| Echo | n/a | echo guard and tail | mic dropped while speaking | browser AEC |
| Voice barge-in | n/a | no: mic dropped while speaking; echo check in the tail | no | yes |
| Context across reconnect | n/a | resumption handle replayed | handle not replayed | same interaction id reconnected |
| Device loss | n/a | session rebuilt | not found in sections read | **now** switches to default mic and reconnects |

## 10. Tool execution and events compared

| | OpenComputer | Mark-LVIII | Kaizumi | REPLIC |
|---|---|---|---|---|
| Dispatch | `switch` in `execute` | registry plus branches in `_execute_tool` | branches in `_execute_tool`, optional queue | schema validation, planner, permissions, serial queue |
| Ordering | serial | serial within a turn | serial within a turn; queue for agent tasks | one queue for every source, bounded |
| Cancellation | AbortSignal between steps | interrupt flag, confirm cancel | `cancel_flag` checked between plan steps | generation-scoped AbortSignal, deadline, duplicate-id block |
| Events | IPC messages to renderer | UI callbacks, dashboard broadcast | UI callbacks and logging | typed `EventBus` |

REPLIC's dispatcher, permission manager and event bus were already the strongest of the four designs for this job. They were extended, not replaced.

## 11. How the selected ideas improve REPLIC

Studying the guards in these projects led to a re-reading of REPLIC's own click path, which showed two real defects:

- A click without coordinates ran at the pointer position **after** approval, that is, where the user had just clicked "Allow".
- Nothing checked that the approved window was still under a mouse target when the click was sent.

| Idea | Improvement in REPLIC | Files |
|---|---|---|
| Bound approval | Pointer fixed at planning time; target re-checked after approval | `src/tools/actions.ts`, `dispatcher.ts` |
| Accessibility grounding | Screenshots list named controls; no backend change | `src/screen/screen-engine.ts`, helper |
| Pre-action guards | Password fields and own windows refused; pointer landing verified | `actions.ts`, `security/policy.ts`, helper |
| Corner fail-safe | Stops queued work and revokes grants | helper, `dispatcher.ts` |
| Honest outcomes | Input results say "sent, not verified" | `actions.ts`, `dispatcher.ts` |
| Repeat guard | A twice-refused request is not asked a third time | `dispatcher.ts` |
| Device recovery | Lost microphone replaced, same call resumed | `web/media-host.ts` |
| Narrow UI bridge | Facade and allowlisted IPC for a desktop UI | `src/integration/` |

Details, alternatives and tests are in [`ARCHITECTURE_DECISIONS.md`](../ARCHITECTURE_DECISIONS.md).

The reference repositories are not treated as evidence that REPLIC's own features work. Every REPLIC capability must be tested independently.
