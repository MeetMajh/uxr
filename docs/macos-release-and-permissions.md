# UXR Device Bridge — macOS build, permissions and release

UXR Device Bridge is a single Electron application with OS-specific native helpers. The control plane, device protocol, app-approval model, session lifecycle, web SDK and WebRTC signaling are shared across Windows and macOS. macOS-specific behavior is implemented through `native/mac/UxrMacHelper.swift`.

## Supported host target

- macOS 12.3 or later (the Electron package baseline in this release).
- Universal binary target: Apple Silicon (`arm64`) and Intel (`x86_64`).
- Node.js 22+, npm 10+, Xcode Command Line Tools and Swift compiler.
- For release packaging: Developer ID Application certificate, Apple Developer account/team, notarization API key or Apple ID app-specific password, and an HTTPS update feed.

The Mac helper uses AppKit/Launch Services for application discovery and launch, CoreGraphics for window enumeration and scoped input events, and ApplicationServices Accessibility APIs for remote keyboard/pointer control. Application bundle paths stay on the Mac; only stable IDs and app metadata are synchronized.

## Develop on a Mac

From the repository root:

```bash
xcode-select --install
npm install
npm run build --workspace @uxr/contracts
npm run build --workspace @uxr/web-sdk
npm run build:mac-helper --workspace @uxr/device-bridge
npm run dev:device-bridge
```

To package an unsigned local development DMG/ZIP:

```bash
npm run package:mac-bridge
```

The native helper is built twice (arm64 and x86_64) and combined using `lipo`. The Electron app is packaged as a universal application. A development helper is ad-hoc signed; that is appropriate only for local development and does not establish publisher identity or Gatekeeper trust.

The browser Gamepad API is shared, but this release does not include a macOS virtual-controller backend. Do not build the Windows `UxrGamepad` / `libvirtualhid` helper on macOS. A Mac virtual gamepad is a future provider integration requiring a compatible implementation, licensing, Apple security/entitlement review and physical-device testing. Keyboard/mouse input and video streaming do not depend on virtual gamepad support.

## macOS privacy permissions

macOS intentionally controls screen capture and synthetic input separately.

1. **Screen Recording / Screen & System Audio Recording:** macOS prompts when the app first requests a capture. If denied or the app does not appear, open System Settings → Privacy & Security → Screen Recording (wording may vary by macOS version), enable UXR Device Bridge, then quit and reopen it.
2. **Accessibility:** remote keyboard and pointer input requires the UXR native helper to be trusted in System Settings → Privacy & Security → Accessibility. The app can request permission and open the relevant settings pane. Reopen the app after changing the setting if input remains unavailable.
3. **Application selection:** the user chooses one visible window. Input is allowed only while the selected application is foreground. UXR does not provide unattended system-wide control.
4. **Audio:** system-audio capture is opt-in and experimental; it may contain audio from other applications. Leave it disabled unless the user explicitly needs it.

The app cannot grant these permissions on behalf of the user, suppress TCC prompts, or bypass Apple privacy controls. Screen recording and Accessibility permissions are independent: a user may permit video capture but decline remote input.

## Signed and notarized release

Set these release secrets in the build environment:

- `UXR_MAC_RELEASE_BUILD=1`
- `CSC_NAME` or `UXR_MAC_SIGNING_IDENTITY` — Developer ID Application identity.
- `APPLE_TEAM_ID`
- Either `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, or `APPLE_ID` and `APPLE_APP_SPECIFIC_PASSWORD`.
- `UXR_UPDATE_URL` — HTTPS generic update feed.

Then run:

```bash
npm run package:mac-bridge:signed
```

The electron-builder configuration enables hardened runtime, code signing and notarization for this release path. A real signed/notarized artifact must be produced and validated on macOS before public distribution. Do not put signing credentials in the repository or `.env` committed to source control.

## Validation limits

Linux CI can parse the Swift syntax but cannot compile or type-check AppKit, ApplicationServices or CoreGraphics APIs. The `macos-14` CI job builds the universal helper against the actual macOS SDK. Physical Mac testing is still required for TCC prompts, window capture, Apple Silicon and Intel execution, multi-display coordinates, Accessibility input, login startup, update installation and WebRTC across networks.

A successful build does not imply that every Mac application is streamable. DRM-protected content, elevated/system apps, exclusive presentation surfaces, game anti-cheat, raw input and application-specific restrictions may limit capture or control.
