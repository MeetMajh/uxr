# Device Bridge desktop-to-browser acceptance test

This acceptance test proves that a desktop host can run an installed application and deliver the selected window to a separate browser device without installing that application on the viewer.

## Preconditions

- UXR API deployed over HTTPS/WSS, with TURN configured for relay testing.
- Supabase migrations `202612170001` through `202612170004` applied to a non-production project and device RPCs tested.
- At least one online paired host.
- A user account permitted to create sessions and an organization administrator permitted to approve applications.
- Use a harmless application first: Notepad on Windows or TextEdit on macOS.

## Windows host

1. Build/install using `scripts/build-windows-device-bridge.ps1` on Windows 10/11 x64.
2. Generate a one-time UXR pairing code and pair the PC.
3. Scan the local application library; verify only metadata and stable IDs are synchronized.
4. Approve Notepad (or another harmless app) in the organization admin interface.
5. From a separate device, open the UXR Experience Studio and select the Windows resource and paired Windows host.
6. Request a session for the approved app.
7. On the host, locally confirm launch, choose the exact application window and start streaming.
8. On the viewer browser, enter text and verify that it appears in the host app while the host application remains foreground.
9. Switch focus to another local application; verify remote input is rejected and held keys/buttons are released.
10. Stop from viewer, host and organization admin paths; verify each terminates the session and releases input.

## macOS host

1. Build/install using `scripts/build-mac-device-bridge.sh` on macOS 12.3+; verify the helper includes both `arm64` and `x86_64` slices.
2. Launch UXR and grant **Screen Recording / Screen & System Audio Recording** permission when prompted. If denied, open System Settings → Privacy & Security → Screen Recording, enable UXR Device Bridge and restart it.
3. Pair the Mac using a one-time code. Verify the device is listed as `macos`, not `windows`.
4. Scan the local application library; verify TextEdit or another `.app` appears as a `macapp_…` entry while its full bundle path remains local.
5. Approve the application in the organization admin interface.
6. From a separate device, choose the **User-owned Mac application** resource and the paired Mac. The control plane must reject a Windows host for this Mac resource and vice versa.
7. Request a session. On the Mac, locally confirm launch (if requested), choose the exact TextEdit window and start streaming.
8. On first remote input, grant **Accessibility** permission to UXR Device Bridge. If macOS lists `UxrMacHelper.app` separately, authorize that helper as well. Reopen the app if required.
9. On the viewer browser, type text and verify that it appears in TextEdit while the selected window remains foreground.
10. Switch to another app/window; verify remote input is refused and keys/buttons released. Stop the session and verify capture and input helper processes exit cleanly.

## Cross-platform protocol and recovery

- Pair one Windows and one macOS host to the same organization; verify both use the same pairing, inventory, command and lease APIs.
- Select a resource whose execution runtime is `windows`; the Mac host must be rejected with `DEVICE_PLATFORM_MISMATCH`. Repeat for a `macos` resource and Windows host.
- Interrupt the host network for 10 seconds; verify bounded reconnection and host-ticket refresh within the configured server grace window.
- Restart the UXR desktop agent; verify persistent pairing, saved session recovery and explicit local window reselection before capture resumes.
- Revoke a device; verify the credential is rejected, active session ends and the host releases all input.
- Verify gamepad input separately on Windows only in this release. A browser Gamepad API packet being received is not sufficient: a local game must enumerate the virtual controller and respond to its axes/buttons. Do not pass this test unless the Windows virtual HID provider is licensed, installed, signed and enabled. macOS virtual gamepad emulation is not included; record it as a known limitation rather than a failed Mac keyboard/pointer test.

## Acceptance criteria

- The viewer device has no local install of the application being streamed.
- Only approved apps can be requested; app paths stay on the host.
- The owner locally confirms launch and selects the capture window.
- Viewer receives live video and can interact with the approved foreground application.
- No remote input is delivered to another foreground app.
- Input state releases on viewer disconnect, host disconnect, session stop, focus loss and expiry.
- Device platform matching is enforced server-side.
- No plaintext device token is written to disk or exposed to renderer/browser code.
- Direct and TURN-relayed WebRTC paths are both tested.
