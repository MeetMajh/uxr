# UXR Cross-Platform Device Bridge 0.3.0 — Validation Report

Date: 2026-12-17

## Scope

This source snapshot makes macOS a first-class desktop-host target alongside Windows. Both platforms use the same pairing, app-approval, command, session lease, WebRTC signaling and browser SDK protocols. macOS native behavior is implemented in Swift and packaged as a universal helper app.

## Checks completed in this Linux workspace

- `bash -n` passes for `scripts/build-mac-device-bridge.sh` and `apps/device-bridge/native/mac/build-mac-helper.sh`.
- `node --check` passes for the Electron main process, preload, renderer and electron-builder configuration.
- `swiftc -frontend -parse apps/device-bridge/native/mac/UxrMacHelper.swift` passes. This is syntax parsing only, not macOS SDK typechecking or linking.
- Root and Device Bridge package JSON files parse successfully.
- The Windows and macOS build instructions, resource bundle paths, privacy permission controls, CI macOS helper compile job and desktop-to-browser acceptance runbook are present.
- Screen Recording status is read from the Electron process that requests `getDisplayMedia`; Accessibility status is read from the separate native helper process that injects input. The two permissions are not conflated.
- The Windows-only virtual gamepad helper is no longer offered as a macOS build target. The browser Gamepad API transport is shared, but this release does not include Mac virtual HID emulation.

## Not verified here

- This workspace is Linux. It cannot compile/typecheck/link the macOS Swift helper against AppKit, ApplicationServices, CoreGraphics and the macOS SDK, create a universal Mach-O, package a macOS DMG/ZIP or test macOS TCC behavior. The `macos-14` CI job is configured to compile the universal helper, package the universal Electron DMG/ZIP, verify the helper bundle signature and upload unsigned build artifacts, but that CI job has not been run as part of this response.
- The full npm workspace build/typecheck, Electron packaging and control-plane integration tests have not been run in this environment. Do not infer that they pass from syntax checks.
- No actual Intel or Apple Silicon Mac was available for screen capture, app launch, Accessibility input, sleep/resume, reconnect or desktop-to-browser tests.
- No Developer ID certificate, Apple team credentials, notarization API key or update feed was available. No signed/notarized release artifact was created.
- macOS virtual gamepad emulation is not implemented in this release. The Windows virtual-HID provider remains separate and licensed.
- Supabase migrations `202612170001` through `202612170004` still require application and integration testing against a non-production Supabase project.
- Real WebRTC connectivity through STUN and TURN, plus host-to-browser acceptance on two physical devices, remains outstanding.

## Local source checks

```bash
bash -n scripts/build-mac-device-bridge.sh
bash -n apps/device-bridge/native/mac/build-mac-helper.sh
node --check apps/device-bridge/src/main.cjs
node --check apps/device-bridge/src/preload.cjs
node --check apps/device-bridge/src/renderer.js
node --check apps/device-bridge/electron-builder.config.cjs
swiftc -frontend -parse apps/device-bridge/native/mac/UxrMacHelper.swift
node -e "for (const f of ['package.json','apps/device-bridge/package.json']) JSON.parse(require('fs').readFileSync(f))"
```

## Build on macOS

Requirements: macOS 12.3+, Node.js 22+, npm 10+, Xcode Command Line Tools, Swift, `xcrun`, `lipo` and `codesign`.

```bash
./scripts/build-mac-device-bridge.sh
```

This builds the native helper for Apple Silicon and Intel, combines it into a universal helper app, builds shared contracts/SDK and packages the Electron app. For public distribution, configure Developer ID signing and Apple notarization credentials and run `npm run package:mac-bridge:signed`. See `docs/macos-release-and-permissions.md`.

## Required before a Mac pilot

1. Run the build script on a clean Mac and verify universal slices using `lipo -info`.
2. Test on physical Apple Silicon and Intel Macs running the minimum supported macOS and a current release.
3. Grant Screen Recording and Accessibility independently; verify revocation and re-grant flows.
4. Test app discovery, approval and `NSWorkspace` launch using TextEdit and a third-party app.
5. Test video capture, input focus guard, multi-monitor coordinates, keyboard layout, mouse wheel, sleep/resume, login startup, app quit and session recovery.
6. Run desktop-to-browser acceptance over direct ICE and TURN-relayed connections.
7. Verify Developer ID signing, hardened runtime, notarization, stapling, update installation and rollback.
8. Do not advertise Mac virtual gamepad support until a Mac-native provider is selected, licensed, implemented and verified with real applications.
