# Release checklist

## Before public preview

- [ ] Review upstream notices and confirm no Mark-LVIII source/assets are included.
- [ ] Confirm `.env`, tokens, API keys, and personal data are absent from the Git diff.
- [ ] Run `npm install`, `npm test`, and `npm run build` in `desktop-engine/local-agent` on Windows CI.
- [ ] Verify the existing Render `/health` endpoint reports expected configuration without exposing secrets.
- [ ] Connect one Windows agent and verify the short-lived pairing flow.
- [ ] Deny each mutating action and verify no input is sent.
- [ ] Approve harmless pointer movement and verify a fresh screenshot follows.
- [ ] Test reconnect after Wi-Fi interruption and process shutdown.
- [ ] Test Persian Live audio, stop/hang-up, and microphone release in the separate desktop UI.

## Before general release

- [ ] Add a desktop UI with a visible connection state and per-action confirmation.
- [ ] Add an explicit global stop control and cancellation propagation.
- [ ] Add signed Windows packaging and an update strategy.
- [ ] Complete Windows 10 and Windows 11 compatibility testing.
- [ ] Publish a threat model and supported-permissions guide.