# Security model

## Implemented controls

- HTTPS backend URLs only (HTTP allowed for localhost development).
- Outbound WSS agent connection; no inbound network listener on the Windows PC.
- Fixed tool registry and strict argument schemas.
- Local approval and deny-by-default behavior when no approver exists.
- Restricted tools remain blocked.
- Screen capture is on demand and not recorded in the background.
- URL scheme validation is limited to HTTP(S).
- Session and Live credentials remain in memory and are redacted from logs.
- Child processes receive a minimal allowlisted environment.
- Loopback media bridge uses a random one-time token and Host/Origin checks.
- Cancellation of in-flight native operations is reported as outcome unknown, not as a definite failure.

## Known security blocker

The current backend `/agent` endpoint uses one shared `AGENT_SHARED_TOKEN`. This is not suitable for a distributed desktop product. REPLIC requires an explicit `REPLIC_AUTH_MODE=shared-token-dev` opt-in and labels the mode private-development only. Production device enrollment, per-device revocation and device-scoped short-lived credentials are not implemented. See `BACKEND_SECURITY_MIGRATION.md`.

## Not a sandbox

The Windows helper performs fixed input operations with the current user's desktop privileges. Local approval and allowlisting reduce risk but do not create an OS security sandbox. Do not enable automatic or unattended operation for sensitive actions.
