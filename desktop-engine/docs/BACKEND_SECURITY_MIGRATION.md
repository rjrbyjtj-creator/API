# Backend security migration required before public distribution

## Current limitation

The current `/agent` WebSocket in the existing API authenticates with one `AGENT_SHARED_TOKEN`. A desktop package cannot safely contain a permanent shared service secret. The current compatibility mode is therefore for private development only.

## Required production design

1. Authenticated one-time device enrollment initiated by the signed-in user.
2. Generate a unique device key pair on each installation and protect the private key with Windows DPAPI/Credential Manager.
3. Register only the public key and device metadata with the backend.
4. Issue short-lived device-scoped access tokens with explicit audience, expiry and permissions.
5. Refresh using proof of possession; never return a global backend secret.
6. Add per-device revocation and last-seen metadata.
7. Bind WebSocket authentication to the device identity and token audience.
8. Rate-limit enrollment and refresh; audit security events without logging secrets.
9. Provide a migration period for private development, then disable shared-token auth for distributed clients.

Suggested API work (proposal only; not implemented in the production backend): `POST /api/devices/enroll/challenge`, `POST /api/devices/enroll`, `POST /api/devices/token`, `POST /api/devices/revoke`, plus authenticated `/agent` upgrade using a device-scoped token. Exact routes and payloads must be designed against the backend's existing auth model before implementation.

No backend source or Render service was modified as part of this REPLIC package.
