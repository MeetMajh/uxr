# Security, application rights and privacy model

## Security zones

- **Client zone:** browser SDK and user interface; treat as untrusted.
- **Control plane:** identity validation, organization policy, resource authorization, ticket signing and audit.
- **Execution zone:** isolated application host or customer-controlled device/cloud environment.
- **Media zone:** signaling, TURN, SFU and broadcast delivery.
- **Provider zone:** AWS, other cloud providers, app publishers, console ecosystems and identity providers.

## Required controls

- OIDC issuer, audience, signature, expiry and organization membership validation.
- Short-lived role-specific host/player tickets, with session and organization binding.
- Provider credentials held server-side and scoped to least privilege.
- Per-session runtime isolation; no shared writable user profile unless explicitly configured.
- Explicit camera, microphone, clipboard, file transfer, recording and remote-input consent.
- Host-agent pairing using device-bound keys and revocation; no arbitrary inbound host port.
- Application allowlists and OS-level restrictions on host agents.
- Data encryption in transit and at rest, secret rotation, patch policy and audit retention.
- Rate limits, quotas, session expiration, idle teardown and abuse reporting.

## Rights decision is execution-mode-specific

A user's purchase or login may permit local use but does not by itself grant UXR permission to copy, host, distribute, sublicense, cloud-execute or publicly broadcast the software. The rights workflow must record the basis and scope for each resource and deployment mode.

Distinguish at least:

1. UXR-hosted application build with publisher authorization.
2. Customer-provided application licensed to the customer and deployed inside the customer's own cloud/account.
3. User-owned device execution where the user operates their existing local installation and UXR transports the user-authorized experience.
4. Native SaaS API integration authorized by the software vendor and the customer's OAuth consent.
5. Original, commissioned, open-source or public-domain content, each with documented terms.

The resource manifest's `rights` field is a control input, not legal advice or proof by itself. Production launch needs a documented review process and evidence repository.

## Console and mobile cautions

Do not bypass HDCP, DRM, anti-cheat, mobile platform protections or app-store requirements. iOS remote-desktop and streaming-software rules differ from browser access and Android virtualization. Keep native iOS distribution, browser access and remote-device execution as distinct product surfaces.

## Recording and sensitive software

Business applications may expose financial, employee, customer or regulated data. Default to no recording, no clipboard and no file transfer. Require explicit policy and consent for exceptions, plus customer-specific data retention and deletion behavior.
