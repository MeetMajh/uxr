# UXR Device Bridge provider

**Status:** Windows and macOS desktop-agent source alpha. The shared device enrollment, organization approval, command, session and signaling lifecycle is implemented. Native OS packaging, physical capture/input tests, driver/provider verification and public signed release still require platform-specific validation.

## Purpose

The Device Bridge lets an application execute on a user-authorized desktop host while its selected window is delivered to a browser or other UXR-compatible client. The viewer does not install the streamed application. The local host user selects and confirms the application/window and may stop the session at any time.

## Platform support

- **Windows 10/11 x64:** application discovery from Start Menu shortcuts, Windows packaged-app identities and registered Win32 application records; .NET 10/Win32 input helper; optional virtual gamepad provider.
- **macOS 12.3+:** `.app` discovery through `/Applications`, `/System/Applications` and `~/Applications`; Swift/AppKit/Launch Services helper; CoreGraphics window enumeration/input; macOS Screen Recording and Accessibility permissions. Virtual gamepad emulation is not included for Mac in this release; keyboard/pointer remain available.
- **Apple Silicon and Intel:** macOS native helper is built as arm64 and x86_64 slices, then combined into a universal binary.

The shared protocol stores stable IDs and limited application metadata. Executable and app-bundle paths remain on the host. UXR never converts an inventory entry into an automatic software license or streaming right.

## Build

Windows: run `scripts/build-windows-device-bridge.ps1` from the repository root on Windows with Node.js 22+, npm 10+, .NET 10 and Visual Studio C++ build tools if enabling gamepad.

macOS: run `scripts/build-mac-device-bridge.sh` from the repository root on macOS with Node.js 22+, npm 10+, Xcode Command Line Tools and `lipo`. See `docs/macos-release-and-permissions.md` for TCC permissions and signed/notarized release setup.

## Trust model

Pairing uses a short-lived one-time code exchanged for an opaque device credential. The credential is encrypted using the OS-protected Electron safe-storage API and held only in the trusted main process. The server stores a credential hash. The device polls outbound over HTTPS for commands and connects outbound over WSS for media signaling. Host tickets are short-lived and bound to one paired device/session.

Organization administrators approve each discovered application before a session can request it. The host checks the approval again and requires local user confirmation before launching. Remote input is typed, size/rate-limited and constrained to the selected foreground window. macOS Screen Recording and Accessibility permissions remain explicit user grants. No arbitrary shell, remote filesystem or clipboard feature is exposed by the base bridge.

## Production gates

- Apply Supabase migrations 001–004 and validate the pairing/inventory/lease RPCs on a non-production project.
- Configure TURN with short-lived credentials and test both direct and relay paths.
- Build and test the native helper on each supported OS and architecture.
- Test screen capture, app launch, input focus guard, multi-monitor coordinates, device sleep/resume, network reconnect, session expiry and revocation on physical hardware.
- Validate optional virtual HID licensing, driver/broker, OS-version and Apple entitlement requirements separately.
- Sign and publish platform-specific packages; macOS public distribution requires Developer ID signing and notarization, and Windows requires Authenticode signing.
- Complete software licensing, app rights, privacy, security and independent penetration review before public service.
