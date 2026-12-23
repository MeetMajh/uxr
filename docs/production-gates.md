# Production gates and acceptance criteria

No public launch should be declared until the relevant gates for that workload pass. A conference broadcast and a latency-sensitive game do not need identical performance targets, but both need the same identity, rights and operational foundations.

| Gate | Required work | Exit evidence |
|---|---|---|
| G0 Product independence | Remove customer-specific auth, schema, naming and deploy assumptions | Clean deployment and SDK integration in a sample third-party app with no MAJH packages or environment variables |
| G1 Identity & tenancy | OIDC/JWKS, membership claims or membership adapter, RBAC/scopes, revocation | Positive/negative tests for cross-organization reads, starts, stops and resource access; token expiry and issuer/audience rejection |
| G2 Resource registry | Durable versioned manifests, ownership, schema validation, approval workflow and rollback | Resource edits persist across restarts; invalid or pending-rights resources cannot launch; manifest versions are auditable |
| G3 Rights & application governance | Record copyright/licensing basis, territory, execution location, redistribution, recording and anti-cheat restrictions | Each launchable resource has a reviewed rights record tied to its execution mode; no inferred blanket permission |
| G4 Execution adapters | Provider start/stop, capacity allocation, health, logs, callbacks, secrets and cleanup | Adapter conformance tests; failed launch releases capacity; stop is idempotent; runtime isolation is demonstrated |
| G5 Interactive media | TURN, ICE restart, network adaptation, codec negotiation, device testing | WebRTC connects on home, enterprise and mobile-carrier networks; metrics captured across representative endpoint matrix |
| G6 Multi-party media | SFU, participant roles, room authorization, simulcast/SVC, recording controls | Room-scale tests at contracted participant counts; speaker/presenter/spectator permission tests |
| G7 Broadcast | HLS/LL-HLS or equivalent CDN delivery, origin shielding and encoder pipeline | Load-tested audience tiers with measured glass-to-glass latency and CDN egress cost |
| G8 Input and peripherals | Typed input schemas, input allowlists, focus management, controller mapping, clipboard/file policies | No out-of-scope OS control; input is bounded/rate-limited; device/browser compatibility matrix passes |
| G9 Security | Threat modeling, sandboxing, secret management, tenant isolation, patching, pen test, abuse response | Independent review; no critical/high unresolved findings; containment and revocation exercises pass |
| G10 Reliability & operations | Distributed session store, signaling bus, regional routing, autoscaling, cleanup jobs, incident response | Chaos/failover tests; recovery objectives and capacity limits measured and documented |
| G11 Observability & support | Correlation IDs, event logs, metrics, traces, cost allocation and support tooling | Operators can trace a session from authorization through runtime allocation, media quality and teardown |
| G12 Commercial controls | Plans, quotas, billing meters, provider costs, reserved capacity and invoicing | Reconciled usage records; idempotent metering; abuse/cost caps; tenant usage exports |
| G13 Client distribution | Web SDK, desktop agent signing, mobile behavior, app-store review and upgrade strategy | Versioned SDK compatibility; signed host-agent releases; update/rollback and vulnerability response process |

## Suggested workload-specific release gates

### Browser-native interactive demo

Can be the first controlled pilot after G1, G2, G3, G5, G8 and a basic G9 review. It does not prove cloud execution, device bridging or large-scale conferences.

### Business application streaming

Requires G1–G5, G8–G12 plus customer data isolation, private networking where needed, clipboard/file restrictions, session recording policy and software licensing review.

### PC device bridge

**Alpha source present; not yet production-qualified.** The current source includes Windows pairing/self-revocation endpoints, heartbeat/command polling, atomic single-device session reservation, expiring command/session leases, per-device host-ticket binding, a selected-window Electron capture agent, WebRTC host signaling and an optional .NET input helper. The Electron main process alone holds the long-lived device token; the native input helper binds the HWND to its original process ID and checks foreground focus.

Requires G1–G5 and G8–G13, but the remaining Windows-specific evidence includes: live validation of Supabase-backed device/command persistence across restarts and replicas; proof-of-possession/device key enrollment; signed Authenticode release; signed update/rollback; independent security review; per-window capture and audio validation across Windows/Electron versions; encoder and network matrix; focus/input safety tests; sleep/resume and crash recovery; TURN-relayed browser-to-agent test; and title-by-title protected-content/anti-cheat compatibility handling. Memory storage is development-only; multi-replica deployment still requires the Supabase migration/RPC integration test and a distributed signaling/presence layer.

### Android cloud execution

Requires G1–G5 and G8–G13 plus Android image lifecycle, device identity/Play Services policy, app licensing, isolation and hardware/DRM compatibility testing.

### Console remote play

Requires all relevant security/media gates plus console-vendor policy review, game-specific rights review, approved client/capture path and support process. No console proprietary protocol reverse engineering is part of the core plan.

### Conference, church and workshop

Requires G1–G3, G5–G7, G9–G12, participant moderation, consent/recording controls, accessibility, safeguarding/abuse workflows, CDN strategy and event support runbooks.

## Engineering targets versus release commitments

Targets such as input-to-photon latency must be measured by workload, region, endpoint, access network and percentile. Do not state a universal latency guarantee. Establish p50/p95/p99 baselines before setting customer-facing SLAs.
