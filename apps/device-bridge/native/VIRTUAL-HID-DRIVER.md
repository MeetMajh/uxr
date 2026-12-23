# Optional virtual HID / gamepad providers

The browser-side transport is platform-neutral: UXR reads the standard Gamepad API and sends normalized controller state over the authenticated WebRTC data channel. A native host adapter must expose that state as a controller visible to the application running on the host.

## Windows

The current Windows helper targets `libvirtualhid` and its Xbox 360 profile. The compatible Virtual HID Driver is a separate licensed installation and is not bundled, silently installed or modified by UXR. Administrators must obtain it from the upstream project, review its current license and supported Windows versions, and install it using normal Windows driver trust controls. Driver installation may require administrator privileges and a restart.

The current upstream documentation describes Windows 11 21H2+ as the primary supported target and Windows 10 2004 as best-effort; verify the upstream release notes and license before distribution.

## macOS

**A macOS virtual-HID provider is not implemented in this release.** The browser Gamepad API transport works, but there is no Mac-native virtual controller backend. Do not compile or package the Windows `UxrGamepad` / `libvirtualhid` helper on Mac. Selecting a Mac provider is a future engineering task requiring provider compatibility, licensing, Apple security/entitlement review and real-game testing.

## Fallback behavior

Virtual gamepad support is detected per host at runtime. If the native provider is absent, unlicensed, unavailable or unsupported, UXR reports virtual gamepad emulation as unavailable; keyboard and pointer input remain separate where supported.

The older ViGEmBus project is archived and is not a UXR dependency. UXR does not ship or install a kernel driver as part of the base Device Bridge installer.
