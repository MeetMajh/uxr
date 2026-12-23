# Provider integration strategy

UXR does not attempt to make every execution source look technically identical. It standardizes how a resource is declared, authorized, launched, monitored, streamed and stopped. Provider-specific details remain inside adapters.

## PC and desktop applications

First target: signed Windows and macOS host agents sharing one device protocol, followed by Linux. The agent should pair outbound to UXR using a device-bound key, receive a short-lived session grant, launch or attach only to an allowlisted process/window, capture only that application, encode with the system GPU and publish media through WebRTC. Input must be explicitly enabled and scoped to the selected application. Clipboard/file features remain disabled by default.

The agent should not accept anonymous inbound remote-desktop connections. Pairing, device revocation, session claims, host telemetry, application allowlists and signed updates are mandatory.

## Cloud desktop / business applications

For licensed Windows/Linux applications, prefer customer-owned cloud environments or a provider that offers an official browser streaming SDK. A cloud adapter manages image/build identifiers, capacity groups, start/stop and provider session URLs. UXR supplies customer identity, policy, usage and the common browser surface.

## Android

Support separately:

- cloud virtual Android instances;
- managed physical Android devices;
- user-authorized physical Android device bridge.

Compatibility needs to account for app architecture, Play services/certification, Play Integrity, DRM, hardware features, device identity and app/publisher rules. A virtual Android image must not be marketed as supporting every Play Store app.

## iOS/iPadOS

Do not plan a general-purpose iOS cloud VM as a dependency. Use browser-native apps, vendor-supported cloud delivery, a managed fleet of physical Apple devices for appropriate workflows, or user-owned physical-device connections where platform rules permit. Native iOS app distribution must be independently reviewed against Apple's current App Review Guidelines; browser access should not be conflated with App Store distribution.

## Console

Potential adapters include approved Remote Play client integration or compliant capture from a user-owned physical console. The UXR core does not reverse engineer console protocols or bypass HDCP/DRM/anti-cheat. A remote console farm would require vendor/platform agreements, hardware operations, account separation and per-title rights clearance.

## API-native software

If a product provides a well-supported API and OAuth, integrate its data/workflows natively rather than streaming the full UI. The native integration adapter has no video session; it returns a provider connection/configuration and uses encrypted server-side token storage. QuickBooks Online is an example: users authorize a registered app through Intuit OAuth 2.0 and the integration operates within granted scopes.

## Conference / live event media

Use an SFU for multiparty real-time interaction and a CDN-backed broadcast pipeline for large view-only audiences. Keep session/room authorization in the control plane, but let the media provider manage RTP forwarding, simulcast/SVC, congestion control and recording primitives. UXR maintains participant roles, retention and consent policies.

## Adapter readiness

An adapter must report explicit readiness and supported capabilities. The API must never silently route a resource to an adapter that merely has a class stub or placeholder configuration.
