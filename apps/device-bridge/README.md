# UXR Device Bridge 0.3.0 — Windows and macOS

A separately installable desktop host agent. The computer executes locally installed applications; UXR brokers application authorization, session lifecycle, capture and typed remote input. The viewing device needs only a compatible browser/client, not a local installation of the streamed application.

## Shared architecture

Windows and macOS share the same Electron application shell, device identity protocol, one-time pairing, resource catalogue, application approval model, command queue, session leases, WebRTC signaling, browser SDK and control-plane API. OS-specific functionality is isolated in native helpers:

- **Windows:** .NET 10 LTS helper using Win32 window/input APIs; discovery from Start Menu, packaged app identities and registered Win32 applications.
- **macOS:** Swift helper using AppKit/Launch Services for app bundles, CoreGraphics for window inventory and scoped input, and ApplicationServices Accessibility APIs. Supports Apple Silicon and Intel universal packaging.

Local executable or bundle paths remain on the host. The control plane receives application names, publisher/version metadata, stable app IDs, source and launch kind. An organization owner/admin must approve applications before UXR can request them. The local host user confirms launching an approved application and selects the exact window to capture. UXR does not expose an arbitrary shell, remote file manager or system-wide unattended input.

## Build and develop on Windows

Requirements: Windows 10/11 x64, Node.js 22+, npm 10+, .NET 10 SDK, CMake 3.25+, Git and Visual Studio Build Tools with C++23 support.

From repository root in PowerShell:

```powershell
.\scripts\build-windows-device-bridge.ps1
```

This installs workspace dependencies, builds shared contracts/SDK, publishes the .NET input helper, builds the optional gamepad helper and packages the NSIS installer. A separate compatible Virtual HID driver is required for virtual gamepad support and is not bundled.

## Build and develop on macOS

Requirements: macOS 12.3+, Node.js 22+, npm 10+, Xcode Command Line Tools (Swift compiler, SDK, `lipo`, `codesign`). Xcode 15+ is recommended for the current toolchain.

From repository root:

```bash
xcode-select --install
npm install
npm run build --workspace @uxr/contracts
npm run build --workspace @uxr/web-sdk
npm run build:mac-helper --workspace @uxr/device-bridge
npm run dev:device-bridge
```

Create a local universal DMG and ZIP:

```bash
npm run package:mac-bridge
```

The Swift helper is compiled separately for `arm64` and `x86_64`, then combined with `lipo`. Electron packages a universal app. Local development uses ad-hoc helper signing; public distribution requires Developer ID signing, hardened runtime and notarization. See [`docs/macos-release-and-permissions.md`](../../docs/macos-release-and-permissions.md).

### macOS privacy permissions

- **Screen Recording / Screen & System Audio Recording:** required to capture a window. The user enables UXR Device Bridge in System Settings → Privacy & Security → Screen Recording (label varies by macOS release). Restart UXR after changing the permission if necessary.
- **Accessibility:** required for remote keyboard and pointer events. The user must authorize UXR in System Settings → Privacy & Security → Accessibility.
- The app exposes buttons to check permission status, request Accessibility authorization and open the corresponding settings pane. It cannot grant or bypass macOS TCC permissions.
- Video and remote input permissions are separate: a user can allow capture and decline remote input. Input remains restricted to the selected foreground application window.
- System audio capture is opt-in and experimental; it may include audio from other applications.

### macOS virtual gamepad status

The browser Gamepad API and UXR controller-state transport are platform-neutral, but this release does **not** include a macOS virtual gamepad provider. The Windows `UxrGamepad` / `libvirtualhid` helper is Windows-specific and must not be built on macOS. A Mac provider remains a separate integration requiring a compatible virtual HID implementation, licensing review, Apple security/entitlement review and real-device validation. Until it passes those gates, macOS reports virtual gamepad unavailable. Keyboard/pointer interaction and video delivery remain available.

## Device lifecycle and reliability

- Device credentials and active session recovery state are encrypted using Electron OS-protected `safeStorage` in the trusted main process.
- Tray/background operation, optional user-login startup, HTTPS heartbeat/command polling and bounded reconnect backoff are supported.
- Host rejoin uses a new short-lived device-bound ticket during the server grace period; browser reconnect obtains a fresh player ticket.
- Capture can remain active during transient transport reconnects if the selected window and app remain available. After app restart or OS restart, the user must explicitly reselect the window and resume capture.
- Session stop, expiry, revocation and input-channel loss release keyboard/mouse/gamepad state.
- Multiple control-plane replicas require `STORAGE_MODE=supabase` and migrations 003–004; memory mode is for development only.

## Signed releases

### Windows

Use the Authenticode release script and a real code-signing certificate. No certificate, driver or signed installer is included.

### macOS

Set `UXR_MAC_RELEASE_BUILD=1`, `CSC_NAME` (or `UXR_MAC_SIGNING_IDENTITY`), `APPLE_TEAM_ID`, an App Store Connect API key (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`) or Apple ID/app-specific password (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`), and an HTTPS `UXR_UPDATE_URL`. Then run:

```bash
npm run package:mac-bridge:signed
```

Never commit signing credentials. A real notarized artifact and install/update test must be completed on macOS before public release.

## Validation status

Cross-platform tests and JS syntax checks can run on any supported development platform. The Mac Swift helper must be compiled with the macOS SDK; Windows uses the .NET/Win32 helper. Native capture/input, Screen Recording and Accessibility prompts, virtual HID controller support, signing/notarization and real PC-to-PC/Mac-to-browser sessions require physical hardware tests. A source parse or TypeScript check is not a native OS runtime certification.
