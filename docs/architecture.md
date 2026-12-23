# UXR Architecture

## Logical planes

### Control plane

Identity validation, organization membership, resource manifests, rights policy, authorization, session lifecycle, adapter selection, scheduling, audit, usage metering and customer configuration.

### Execution plane

The application runtime: browser process, paired desktop, cloud VM/container, Android instance, physical device, console or provider-owned environment.

### Media plane

WebRTC peer transport, TURN relay, SFU routing, HLS/LL-HLS broadcast, audio/video codecs, data channels and input normalization.

### Integration plane

REST API, web SDK, platform SDKs, host agents, webhooks, provider plugins and customer cloud connectors.

## Session lifecycle

`provisioning → awaiting_host → connecting → active → stopping → ended`

Any provisioning or host failure may set `failed`. Expired sessions are terminated and their runtime resources are released. A future scheduler will also manage queued, warm and reserved capacity states.

## Adapter contracts

An execution adapter implements:

- `capabilities()` — runtime types, input support, interactive/broadcast support, readiness and limits.
- `start(request)` — validate the manifest and rights context, allocate the runtime, return a provider session ID and provider-specific client configuration.
- `stop(providerSessionId)` — idempotently release the resource.

A delivery adapter implements:

- `createTransport(session, participants)`
- `authorizeParticipant(session, principal, role)`
- `routeMedia(...)`
- `closeTransport(sessionId)`
- `getQualityMetrics(sessionId)`

The browser-native 0.2.0 demo implements a browser-peer WebRTC path only. SFU and provider media routing remain contracts/roadmap work.

## Resource manifest

Every resource is declared through the `ResourceManifest` contract. It specifies execution adapter, runtime, execution profile, delivery mode/transports, frame-rate or audience guidance, input capabilities, data-transfer permissions, recording policy, rights evidence and availability.

A provider must not infer rights from the resource type or from user ownership. Rights must be explicitly reviewed for the proposed execution model and territory.

## Identity and tenant boundaries

The control plane accepts OIDC access tokens validated against issuer, audience and JWKS. A configurable claim supplies organization membership. A client-supplied `x-organization-id` selects among the memberships in the verified token; it never grants membership by itself.

An enterprise deployment may replace the claim-based membership adapter with a customer-specific membership service. The core uses a neutral `Principal` contract.

## Signaling and media

The current demo uses a short-lived ticket to authorize a host/player WebSocket connection. The player creates an offer; the host answers; ICE candidates are relayed. Media and input are WebRTC tracks/data channels, not WebSocket payloads.

The in-memory `SignalHub` is a development implementation. A multi-instance deployment needs a distributed session/presence store and message bus. Conference and spectator use cases require an SFU and typically a separate broadcast/CDN path.

## Storage

The initial migration defines sessions, audit events, resource manifests and paired devices. The resource and session repositories can use the Supabase adapter where configured; the Windows Device Bridge adds a separate Supabase-backed durable device/application/lease/command registry in migration 003. The default memory repositories remain development-only. Validate all required migrations and distributed signaling/presence before multi-instance or multi-region production deployment.
