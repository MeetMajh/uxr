# Android execution adapter — implementation specification

**Status:** Adapter contract only; no Android runtime is provisioned by 0.1.0.

## Modes

- Virtual Android: an isolated Android instance per session or per customer workspace.
- Managed physical device: an organization-owned Android device assigned to one session.
- User device bridge: a paired Android device executes locally and relays an approved app surface.

## Adapter responsibilities

- Manage image/version, device profile, CPU/RAM/GPU and display density.
- Allocate/recycle isolated instances and clear user state on teardown.
- Connect display/audio capture to UXR media delivery.
- Translate normalized touch, keyboard and gamepad events to Android input.
- Enforce device/app allowlists, identity and device integrity policy.
- Report compatibility restrictions: Play services, certification, Play Integrity, DRM, hardware APIs, ARM/x86, push notifications and licensing.

## Product rules

Do not imply generic Android virtualization supports all Play Store applications. App availability and remote execution rights are independently checked. Customer-supplied APKs should be scanned and accepted only under a documented policy; the platform must not become an unreviewed app distribution store.
