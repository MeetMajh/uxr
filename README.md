# Universal Experience Runtime (UXR)

**Release:** 0.3.0 — provider-neutral runtime with Windows and macOS host agents, application approval, controlled launch and optional controller-input adapters  
**Product category:** Interactive application delivery, remote execution and live experience infrastructure  
**Default mode:** Local development only. Production requires OIDC, durable resource registry, shared signaling/media infrastructure, TURN, provider runtimes and security review.

## Product definition

UXR is a platform-neutral control plane, SDK and adapter system for delivering interactive applications and live experiences to compatible endpoints. A user selects a resource; UXR authorizes the session, chooses an execution adapter, brokers the media/input connection and records lifecycle events.

The product deliberately separates:

1. **Resource definition** — what the application/experience is, its runtime needs, interaction capabilities, delivery mode and rights record.
2. **Identity and policy** — who the user is, which organization they belong to, and what they may launch or control.
3. **Execution** — where the application runs: browser, paired user device, cloud runtime, Android device, console bridge or provider-managed environment.
4. **Media and interaction** — WebRTC/SFU/broadcast delivery and typed input return.
5. **Integration surface** — API, web SDK, host agents and provider adapters.

MAJH Events is an example customer integration. It is not a dependency of the core product.

## What is implemented in this release

- Generic `ResourceManifest` contract with runtime, delivery, interaction, rights and availability fields.
- Manifest validator that prevents a resource being marked available before rights are approved.
- Generic organization-scoped principal model with development auth and OIDC/JWKS verification.
- Resource catalogue API and organization-admin resource registration endpoint (memory or optional Supabase-backed registry).
- Generic session lifecycle API and in-memory or Supabase session repository.
- Signed, short-lived, separate host and player tickets; the browser SDK refreshes its player ticket before reconnecting.
- WebSocket signaling relay for WebRTC offer/answer/ICE exchange, bounded host recovery grace and browser-side signaling reconnection with fresh player tickets.
- Browser-native execution adapter for original sample content.
- `@uxr/web-sdk` with resource listing, session creation/stop, embedded WebRTC player, keyboard and Gamepad API support.
- Demo browser host that streams its own canvas (not the desktop) to the embedded player.
- Cross-platform Device Bridge 0.3.0: one-time pairing, persistent device registration in Supabase mode, heartbeat/command polling, short-lived device-bound host tickets, revocation, application inventory and device leases for Windows and macOS.
- Windows application discovery from Start Menu shortcuts, packaged Windows apps and registered Win32 uninstall records; macOS app-bundle discovery through the Applications directories and Launch Services metadata. Local launch paths remain on the host; UXR stores only metadata and stable application IDs.
- Organization-admin application approval/blocking and controlled local launch by stable application ID. Launch is performed on the host using an OS-specific, scoped launch API; no remote shell or arbitrary command execution is exposed.
- Electron desktop tray agent for Windows and macOS with OS-protected credentials, login startup, reconnect/session-recovery logic, per-window capture consent, and signed-update configuration. macOS native input requires Accessibility permission; Screen Recording remains governed by macOS privacy settings.
- OS-specific input helpers: .NET 10 LTS/Win32 on Windows and Swift/CoreGraphics/ApplicationServices on macOS. Both bind to a selected application window, restrict the input envelope and release controls on focus loss.
- Optional Xbox-compatible virtual gamepad helper fed by the browser Gamepad API. Virtual HID support is provider- and OS-dependent; any separate driver, license, Apple entitlement or system extension remains a separately reviewed dependency and is not bundled.
- Supabase migrations 003–004 and transactional RPCs for Windows/macOS pairing, inventory sync, app approval records, device reservation, command enqueue/acknowledgement, leases, cancellation and revocation.
- Initial adapter contracts and integration guidance for cloud, Android, console, API and conference workloads.

## What is intentionally not represented as complete

| Capability | Status in 0.2.0 |
|---|---|
| Browser-native interactive sample | Implemented in source; requires dependency install and runtime test |
| Generic control-plane API and Web SDK | Implemented in source; needs integration test against installed dependency versions |
| OIDC authentication | Implemented using issuer, audience and JWKS configuration; must be configured against a real IdP |
| Supabase session/audit persistence | Implemented as an optional repository adapter; migration must be reviewed and applied |
| Durable multi-organization resource registry | Supabase-backed resource/session repositories available; production review and migrations required |
| Shared Redis signaling/presence | Not implemented; current SignalHub is single-process |
| Production TURN/SFU/broadcast media | Not implemented |
| Windows and macOS Device Bridge | 0.3.0 cross-platform alpha source; shared device protocol and OS-native helpers defined; Windows/macOS builds, permissions, signing and desktop-to-browser validation required |
| Linux Device Bridge | Not implemented |
| AWS GameLift Streams / WorkSpaces Applications | Integration plans only; no provider SDK or AWS credentials wired |
| Android virtual-device runtime | Adapter contract only |
| iOS virtual runtime | Not assumed; requires physical device or publisher-supported delivery model |
| Console adapters | Contract and compliant integration patterns only; no console protocol implementation |
| QuickBooks Online OAuth connector | Reference integration pattern only; no Intuit app registration or connector implementation |
| QuickBooks Desktop / CRM / ERP remote apps | Require configured Windows runtime and customer software rights |
| Conference SFU and large broadcast | Adapter contract only; no multi-party production media service |

## Run locally

Requirements: Node.js 22+ and npm 10+.

```bash
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:5173`. The control plane listens on `http://localhost:8787`.

Local demo token: `dev:demo-user:demo-organization`  
Local organization ID: `demo-organization`

1. Open the Experience Studio.
2. Select **Neon Runner** (the original browser-native sample) and start it; a browser host window streams its own canvas over WebRTC.
3. To test the desktop Device Bridge, open `http://localhost:5173/device-bridge.html`, generate a pairing code and pair a Windows or macOS agent.
4. In the Experience Studio select **User-owned PC application** or **User-owned Mac application**, refresh paired devices and select a matching online host.
5. On the host, locally confirm any requested app launch, choose a currently open application window and explicitly start streaming.
6. On macOS, grant Screen Recording and Accessibility permissions as required. Keep the selected application foreground for the alpha keyboard/pointer input path. Stop the session from the player or local agent.

The cross-platform Device Bridge is an alpha: Windows requires Windows 10/11 x64 and the .NET 10 SDK; macOS requires macOS 12.3+, Xcode Command Line Tools and a universal Swift helper build. Node.js 22+ and npm 10+ are required on both. Use `scripts/build-windows-device-bridge.ps1` or `scripts/build-mac-device-bridge.sh` on the corresponding operating system. Gamepad input uses the browser Gamepad API. Windows has an optional separately licensed native virtual-controller provider; Mac virtual gamepad emulation is not included in this release. UXR does not bundle third-party drivers or entitlements. macOS Screen Recording and Accessibility permissions are explicit user grants. System audio is opt-in and may include sound from other applications. Protected, exclusive-full-screen and anti-cheat title compatibility is not guaranteed. For production or multi-replica use, configure `STORAGE_MODE=supabase`, apply migrations 001–004 and verify the database RPCs on a non-production project. Memory mode is development-only.

## Workspace layout

```text
apps/
  control-plane/            Fastify API, OIDC, session lifecycle, signaling and adapters
  demo-web/                 Experience Studio demo, browser host and pairing UI
  device-bridge/            Cross-platform Electron host agent; .NET/Win32 and Swift/macOS native helpers
scripts/                  Windows and macOS build and installer packaging scripts
packages/
  contracts/                Resource, principal, session and adapter contracts
  web-sdk/                  Embeddable JavaScript/TypeScript player SDK
supabase/migrations/        Optional persistence schema
integrations/
  majh/                     MAJH-specific identity and embedding mapping
  quickbooks/               QuickBooks Online/Desktop integration patterns
  aws/                      AWS execution-provider design
providers/
  device-bridge/            cross-platform Device Bridge alpha implementation and security model
  android/                  Android execution adapter specification
  console/                  Console bridge/rights design
  conference/               SFU and broadcast adapter design
examples/
  manifests/                Example resource manifest
  embedded-site/            Third-party embedding example
```

## API overview

| Method | Route | Purpose |
|---|---|---|
| GET | `/healthz` | Health and runtime mode |
| GET | `/v1/capabilities` | Adapter readiness and product feature flags |
| GET | `/v1/resources` | List resources visible to an organization |
| GET | `/v1/resources/:resourceId` | Read one visible resource |
| POST | `/v1/resources` | Register an organization-owned manifest (organization admin; Supabase-backed when `STORAGE_MODE=supabase`) |
| POST | `/v1/device-bridge/pairing-codes` | Create a one-time organization-scoped pairing code |
| POST | `/v1/device-bridge/pair` | Exchange a one-time code for a platform-specific paired-device credential |
| GET | `/v1/device-bridge/devices` | List visible paired devices and online state |
| POST | `/v1/device-bridge/commands/next` | Device-authenticated heartbeat and command poll |
| POST | `/v1/device-bridge/commands/:commandId/ack` | Acknowledge a leased device command |
| POST | `/v1/device-bridge/sessions/:sessionId/stop` | Stop a session from its paired device |
| POST | `/v1/device-bridge/unpair` | Revoke the current device and terminate its sessions |
| POST | `/v1/device-bridge/devices/:deviceId/revoke` | Revoke an authorized device |
| POST | `/v1/sessions` | Create an authorized interactive session (include `deviceId` for Device Bridge) |
| POST | `/v1/sessions/:id/player-ticket` | Refresh a player ticket for the authenticated session creator during reconnect |
| GET | `/v1/sessions/:id` | Read a session in an organization |
| POST | `/v1/sessions/:id/stop` | Stop owned or administratively managed session |
| GET | `/v1/stream-config?ticket=...` | Return ICE configuration for a valid short-lived ticket |
| WS | `/v1/signaling?ticket=...` | WebRTC offer/answer/ICE signaling relay |

All REST requests require a bearer access token. Pass `x-organization-id` when the identity token carries multiple organizations. Organization identity is taken from the verified token, not trusted solely from the header.

## Third-party integration

Install or link the SDK package in a connected package registry after the first release, or copy the package into a monorepo during early development.

```ts
import { ExperienceClient } from "@uxr/web-sdk";

const uxr = new ExperienceClient({
  apiOrigin: "https://api.example.com",
  accessToken: currentUserAccessToken,
  organizationId: currentOrganizationId
});

const { resources } = await uxr.listResources();
document.querySelector("#launch")?.addEventListener("click", async () => {
  // Reserve the popup synchronously so browsers do not treat the later navigation as a popup.
  const hostWindow = uxr.reserveExecutionWindow();
  const session = await uxr.createSession("neon-runner");
  uxr.navigateExecutionWindow(session, hostWindow);
  const player = uxr.mountPlayer(session, {
    video: document.querySelector("video")!,
    keyboardTarget: document.querySelector("#experience-stage")!,
    onState: (state, detail) => console.log(state, detail)
  });
  await player.connect();
});
```

For a `browser-peer` provider, open `session.hostLaunchUrl` from a user gesture. Other providers will eventually return a provider-managed player configuration and will not require a browser host window.

See `examples/embedded-site` and `docs/api-reference.md`.

## Production configuration

### OIDC

Set `AUTH_MODE=oidc`, `OIDC_ISSUER`, `OIDC_JWKS_URL`, `OIDC_AUDIENCE` and the claim names. The access token must contain a stable `sub` and an organization membership claim. Use short-lived access tokens, proper audience validation, key rotation and an identity-provider application dedicated to UXR.

### Persistence

Set `STORAGE_MODE=supabase`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` on the API only. Apply migrations `202612170001_uxr_core.sql` through `202612170004_uxr_macos_device_bridge.sql` in order. This enables Supabase-backed resource manifests, sessions, audit events and the cross-platform Device Bridge inventory/device/lease/command store. Memory mode is for local development only. Never expose the service-role key to a browser. Review the service-role RPCs and test them against a non-production Supabase project before a pilot. The resource table remains a basic manifest store; production still needs version history and a broader resource approval workflow.

### Cross-platform Device Bridge 0.3.0

The Windows host discovers Start Menu, packaged and registered Win32 applications; the macOS host discovers installed `.app` bundles from Applications directories and system application folders. Both upload metadata only and keep launch targets local. Organization owners/admins approve or block stable application IDs. Launch requests reach the paired host, where the device owner explicitly confirms and starts the app before selecting the capture window. The remote browser does not install the streamed software.

Gamepad input uses the browser Gamepad API. Windows has an optional separately licensed native virtual-controller provider. macOS virtual gamepad emulation is not included in this release; a Mac-native provider requires separate implementation and Apple security/licensing review. Keyboard and pointer remain available. See `apps/device-bridge/README.md`, `docs/macos-release-and-permissions.md` and `docs/device-bridge-desktop-to-browser-acceptance.md`.

For release builds, configure a real Authenticode certificate subject DN, HTTPS update feed and certificate credentials; see `apps/device-bridge/native/package-signed-release.ps1` for Windows and `docs/macos-release-and-permissions.md` for macOS Developer ID signing/notarization. The repository does not contain a signing certificate or a pre-signed installer.

## Media

Set HTTPS/WSS origins and provision TURN with short-lived credentials. The current demo uses direct WebRTC peer connections and a single-process signaling hub. Do not horizontally scale it until shared presence and message routing are introduced. Add an SFU/media router before multi-viewer sessions or conference rooms.

### Provider rights and app licensing

Do not treat a user's purchase or account login as automatic permission for UXR to host, copy, redistribute or cloud-stream an application. Use an execution/rights workflow appropriate to each title, software publisher, territory, provider and deployment model. User-device execution is a separate mode from UXR-hosted execution, but still requires terms and platform-policy review.

## Verification

```bash
npm run test:contracts
npm run typecheck
npm run build
```

Then run a browser-to-browser session on desktop Chrome/Firefox/Safari where supported, then test iOS Safari and Android Chrome over real Wi-Fi and cellular networks. Localhost validation is not a substitute for TURN and production browser compatibility tests.

See `providers/device-bridge/README.md` for desktop pairing/build instructions, `docs/macos-release-and-permissions.md` for Mac permissions and signing, `docs/windows-device-bridge-security.md` for its trust model, `docs/production-gates.md` for exit criteria and `docs/known-limitations.md` for the exact boundary of this build.
