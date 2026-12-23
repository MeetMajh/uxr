# Known limitations of UXR 0.3.0 and cross-platform Device Bridge alpha

## Platform foundation

1. The original browser-native sample is the only execution adapter exercised as an application source in this environment. Windows/macOS Device Bridge 0.3.0 is source alpha and has not been built or run on either operating system in this Linux environment.
2. Durable device state is implemented through the Supabase device registry and migration `202612170003`; durable resource/session repositories are separately configured. `STORAGE_MODE=memory` is single-process development mode. Database migrations and transactional RPCs still need to be applied and integration-tested on a non-production Supabase project before pilot.
3. The `SignalHub` remains single-process. Multi-replica signaling/presence, SFU media routing and conference broadcast are not implemented.
4. TURN settings are static environment configuration. Production needs authenticated short-lived TURN credentials, network adaptation, ICE restart telemetry and relay-scale testing.
5. Production OIDC configuration, enterprise membership lifecycle, SCIM, service accounts, step-up authentication, quotas, billing, metering, autoscaling and regional scheduling need deployment-specific implementation and validation.

## Desktop Device Bridge (Windows and macOS)

- Windows discovery covers Start Menu shortcuts, packaged Windows Apps and registered Win32 application records. macOS discovery covers `.app` bundles in system and user Applications directories; it is not exhaustive and does not discover every portable, sandboxed or privately deployed application. It is best-effort and will not discover every portable or privately deployed application. Only metadata and stable IDs are sent to UXR; the executable/activation target stays on the host.
- UXR organization admins approve or block discovered application IDs. The Windows or Mac user must locally confirm launch and separately select/authorize the capture window. There is no remote shell or arbitrary command execution.
- Launch compatibility varies. Applications that require elevated privileges, launch through complex bootstrap chains, run anti-cheat, use protected content, exclusive full-screen, raw input or special device access may not work. An inventory entry does not imply remote compatibility or a streaming license.
- Capture and remote input require the target window to remain available and, for the current Win32 helper, foreground. Focus-bound input is a safety constraint, not a general-purpose remote desktop service.
- The browser Gamepad API and normalized controller transport are implemented. Windows has an optional separately licensed `libvirtualhid` virtual-controller helper. **A macOS virtual-gamepad provider is not included in this release**; only the browser transport exists on Mac until a compatible native provider passes licensing, Apple security review and hardware validation. Controller emulation is unavailable on Mac in this release; keyboard/pointer support remains separate.
- System loopback audio is opt-in and may include sound from other local applications. It is not per-application audio isolation.
- The Electron agent includes tray/background mode, optional start-at-login, OS-protected local credential/session storage, host reconnect and session recovery. Windows/macOS reboot, sleep/resume, crash recovery, update rollback, macOS TCC permission behavior and long-duration soak tests still need physical-machine validation.
- Signed updates are configured but not delivered as part of this repository. A real Authenticode certificate, exact publisher subject DN, HTTPS update feed and signed release artifacts are required.

## macOS-specific limitations

- Screen capture requires the user to grant Screen Recording / Screen & System Audio Recording permission. Remote keyboard and pointer input requires a separate Accessibility grant. UXR cannot grant or bypass either permission.
- The Swift helper is syntactically parsed on Linux, but AppKit/ApplicationServices/CoreGraphics typechecking and native compilation require the macOS SDK. Universal packaging and notarization also require macOS.
- The current macOS helper uses app-bundle paths locally and supports selected foreground windows. Some sandboxed, DRM-protected, secure, elevated, exclusive-full-screen or game-protected surfaces may not be capturable or controllable.
- macOS virtual gamepad is not implemented in this release. Do not package or advertise a Mac virtual controller until a native provider and its licensing, Apple security model and real-game compatibility are verified.

## Other execution and delivery adapters

- AWS GameLift Streams/WorkSpaces Applications, Android virtual devices, iOS physical-device orchestration, console bridges, native SaaS connectors and production conference media remain integration projects; no live provider credentials are included.
- UXR is not a universal way to embed Xbox, PlayStation, Amazon Luna, Steam or other closed gaming services. Compatibility depends on authorized user-side clients or provider APIs, publisher rights, software licensing, platform policies and anti-cheat/DRM restrictions.
- QuickBooks Online and other SaaS integrations require publisher OAuth registration and API permissions. QuickBooks Desktop and other Windows applications require customer-authorized execution and appropriate software licenses.
- Conference, church and workshop workloads still require production SFU/broadcast infrastructure, moderation, safeguarding, recording consent, accessibility, support and load testing.

## Verification boundary

- Source tests exercise device pairing, role-based approval, device reservations/leases, command lifecycle and signaling recovery. The focused test suite has 12 passing tests in this development environment.
- Contracts and Web SDK TypeScript checks and Electron main/preload/renderer syntax checks pass in the available environment. Full workspace installation/build is blocked here by npm registry connectivity; full Fastify typecheck against installed dependencies has not completed.
- The Supabase adapter compiles under a focused check using a temporary type stub, but no live Supabase migration or RPC integration test has been run.
- The environment is Linux and has no .NET 10 SDK, Windows SDK, Visual Studio C++ toolchain or Virtual HID Driver. The C# helper, C++ gamepad helper, Windows installer, Authenticode signing, driver installation and actual PC-to-PC streaming/controller test have not been executed.

See `VALIDATION.md`, `docs/device-bridge-desktop-to-browser-acceptance.md` and `docs/macos-release-and-permissions.md` for the current test record and acceptance procedure.
