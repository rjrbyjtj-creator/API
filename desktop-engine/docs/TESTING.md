# Testing

## Automated

```powershell
npm ci
npm run typecheck
npm test
npm run test:integration
npm run build
```

The GitHub Actions workflow is configured to run type/build/test checks on Windows and Ubuntu; do not treat it as passed until the workflow result is green. Tests use fake providers/drivers and do not send paid Gemini requests or perform real clicks.

## Manual Windows acceptance

Run only after the user explicitly authorizes testing on their PC:

1. `npm run doctor` checks Node, monitor enumeration, screenshot capture, browser discovery and backend health.
2. Verify pairing and authenticated `/api/status` against the configured development backend.
3. Verify Persian input, ZWNJ, newline and Unicode typing in a harmless text editor.
4. Verify monitor selection and coordinate mapping at Windows display scales 100%, 125%, 150% and 200%.
5. Verify microphone permission, speaker output, mute, silence and stop behavior.
6. Verify Live expiry and reconnect behavior with a real authorized test session.
7. Verify that closing/hiding the future UI does not stop the Live session.
8. Verify cancellation does not cause blind replay of an in-flight action.

Do not mark a manual test as passed until it has actually been run and its environment/results recorded.


## Current review-environment result

The merged source had 57 selected unit tests pass and the event-contract integration test pass using available tooling. Seven unit tests and six integration tests were not run because the locked `ws`/`esbuild` packages and PowerShell were unavailable. Microphone replacement, mute preservation, shutdown cleanup and terminal-status cleanup were also manually simulated in a VM harness, but not in a real browser/WebRTC session. `npm ci` did not complete, so this is not an official full-suite result. See `STATUS_AND_GAPS.md`.
