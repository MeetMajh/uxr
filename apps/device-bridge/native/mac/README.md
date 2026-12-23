# macOS native helper

The supported macOS host helper is `UxrMacHelper.swift`. It discovers approved `.app` bundles, launches only an approved stable application ID, enumerates capture windows, checks macOS privacy permissions and forwards scoped keyboard/pointer input after the user grants Accessibility permission.

Build it on macOS with Xcode Command Line Tools:

```bash
npm run build:mac-helper --workspace @uxr/device-bridge
```

The result is a universal `UxrMacHelper.app` for Apple Silicon and Intel Macs. The Electron package bundles it under `Contents/Resources`.

## Virtual gamepad status

The cross-platform browser Gamepad API and WebRTC controller-state protocol are implemented. A **macOS virtual gamepad provider is not included in this release**. Do not try to compile the Windows `UxrGamepad` / `libvirtualhid` helper on macOS. A Mac provider needs a separately selected and reviewed macOS-compatible virtual HID implementation, its own licensing and Apple entitlement/system-extension path, and hardware testing. Until that provider passes those gates, the agent reports virtual gamepad unavailable; keyboard and pointer input remain available.
