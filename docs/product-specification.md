# UXR Product Specification v1.0

## Product goal

Provide a vendor-neutral access and orchestration layer for interactive applications and live experiences. A customer integrates UXR once; UXR then routes each resource to an appropriate execution and delivery adapter.

## Core entities

- **Organization:** tenant boundary for users, resources, policies and usage.
- **Principal:** authenticated user or service identity, with organization memberships, roles and scopes.
- **Resource:** application or experience described by a versioned Resource Manifest.
- **Execution adapter:** starts and stops the runtime where the resource executes.
- **Delivery adapter:** transports video, audio and input to and from clients.
- **Session:** time-bounded, policy-controlled invocation of a resource.
- **Participant:** person or device with a session role (owner, operator, presenter, collaborator, spectator or moderator).
- **Rights record:** permission basis and review state governing execution, streaming, recording, geography and redistribution.
- **Device:** enrolled host or endpoint with a revocable identity.

## Non-goals

- UXR is not a game publisher, app store, software license reseller or universal game-account proxy.
- UXR does not promise that every console, mobile app or desktop title can be remotely executed.
- UXR does not bypass DRM, anti-cheat, HDCP, platform security or publisher terms.
- UXR does not replace source application APIs when native integration is more secure and efficient.
- UXR does not require all media to use one protocol.

## Resource delivery modes

- `interactive`: one or more users interact with a remote application.
- `broadcast`: one or more presenters publish to a large mostly-view-only audience.
- `hybrid`: interactive rooms plus broadcast/spectator distribution.
- `api`: native application integration without a remote media stream.

## Execution locations

- Browser-native or browser-isolated application.
- User-controlled desktop/device with a paired host agent.
- Customer-controlled cloud account or private network.
- UXR-managed cloud execution pool.
- Virtual Android device or managed physical Android device.
- Physical iOS device pool or publisher-supported iOS delivery.
- Authorized console Remote Play or compliant physical capture bridge.
- Provider-managed software/API integration.

## Product invariants

1. Organization membership is verified from trusted identity claims or an external membership adapter.
2. A resource is not launchable until its rights record is approved and its execution adapter is ready.
3. The client never receives provider secrets, service-role keys or host-agent private keys.
4. Host and player tickets are short-lived, session-scoped and role-specific.
5. Execution isolation and data-plane routing are explicit per resource manifest.
6. Recording, clipboard, file transfer, camera and microphone permissions are separate policy decisions.
7. Media and control plane services scale independently.
8. Platform-specific constraints are surfaced as capabilities, not hidden behind false compatibility claims.

## Performance profiles

Performance budgets are measured at input-to-photon for interactive applications, glass-to-glass for media, and task-response for business applications. Targets must be differentiated by region, access network, frame rate, codec, endpoint and workload. The product must publish measured percentiles rather than universal latency promises.
