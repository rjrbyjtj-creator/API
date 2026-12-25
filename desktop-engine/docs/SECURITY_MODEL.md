# Security model

## Trust boundaries

- The Render API is the control plane and holds the permanent Gemini credential.
- The local agent is the only component with access to screen capture and input APIs.
- The desktop UI holds only the short-lived paired session token and Live interaction token.
- The model and all page/document/screen contents are untrusted. They cannot authorize actions or change the permission policy.

## Authorization

The local agent accepts only a fixed tool allowlist. It validates request IDs, argument shapes, coordinate ranges, URL protocols, and payload sizes. Every mutating action requires an explicit confirmation in the local terminal. Denial, timeout, malformed input, and unsupported tools fail closed.

## Data handling

Screenshots are captured on demand, resized, compressed, and transferred only over the authenticated TLS WebSocket. There is no background screen recording or persistent screenshot store in this agent. Do not add logging of screenshots, typed text, credentials, or tokens.

## Explicit non-goals

No arbitrary shell execution, arbitrary code execution, unrestricted file access, credential extraction, stealth, persistence, security-setting changes, purchases, or message sending are exposed as model tools.

## Operational safeguards

- Keep `AGENT_SHARED_TOKEN` in Render and the local ignored `.env` file only.
- Do not expose the local agent's machine to inbound network connections.
- Do not run elevated unless a separate, reviewed requirement exists.
- Keep confirmation enabled for every action that changes desktop state.
- Stop the process immediately if unexpected actions are requested.