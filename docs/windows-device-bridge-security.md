# Windows Device Bridge — security model

## Trust boundaries

1. UXR control plane authenticates the organization and user.
2. A one-time pairing code binds a Windows agent to that organization/user.
3. The Electron main process receives an opaque random device credential; it stores the credential encrypted with Electron's asynchronous `safeStorage` API and honors key-rotation responses. The renderer never receives it. The control plane stores only its SHA-256 hash in the configured registry (in memory for local development or Supabase in durable mode).
4. The agent polls the control plane over HTTPS. The control plane returns one short-lived host ticket in a leased command.
5. The agent opens WSS signaling and joins only the session named in that ticket. The host ticket contains the paired device ID and the control plane verifies it against session metadata.
6. WebRTC transports media and typed input. The host agent only accepts the narrow input envelope types it understands.

## Host-side protections

- Electron context isolation enabled; Node integration disabled; sandbox enabled.
- Credentials are encrypted through Electron `safeStorage` asynchronous APIs before local persistence. If encrypted persistence fails after pairing, the agent attempts to revoke the newly created device credential. On Windows, DPAPI protects against other Windows user accounts, not malicious processes running as the same logged-in user; this is at-rest protection, not a same-user malware boundary.
- Capture sources are enumerated locally; the user must select an exact window and explicitly start capture.
- The agent has no inbound listener.
- The optional input helper binds the selected HWND to its original process ID, accepts a strict allowlist and checks that the same window is foreground before sending input.
- Alt, Windows keys and clipboard shortcuts are excluded. Clipboard and file transfer are disabled.
- The local owner can stop the agent or streaming session at any time.
- No remote command execution, shell, filesystem browse or local keystroke collection is provided.

## Known limitations and risks

- `STORAGE_MODE=memory` is a development-only registry. The Supabase-backed registry and migration 003 provide durable device/application/lease/command state, but this SQL and its RPCs still require a non-production integration test across API restarts and replicas.
- Device tokens are bearer credentials. Production requires durable hash storage, rotation, per-device revocation, TLS, abuse detection and ideally device public-key proof-of-possession.
- Input injection uses Win32 `SendInput`; foreground verification is a best-effort focus boundary, not an OS sandbox. A race is possible between focus check and injection. It may also interfere with the local user's mouse/keyboard while a session is active.
- The Win32 input helper supports keyboard/pointer/wheel. A separate optional virtual gamepad helper can expose an Xbox-compatible controller when the separately licensed Virtual HID Driver is installed; raw input, kernel-level input or every exclusive full-screen game are not supported. Remote input requires the selected target window to remain foreground on the host PC.
- Window IDs are taken from Electron's Windows desktop-capture source IDs; validate on every supported Electron/Windows version.
- Protected content, anti-cheat, DRM and platform restrictions are not bypassed. Incompatible applications must fail or be listed as unsupported.
- System loopback audio may include sound from applications other than the selected window. It is disabled by default and must require explicit opt-in; do not use it where other local audio may be sensitive.
- The agent has update-check/download/install wiring and release-signing configuration, but no signed installer or published update feed is included in this source package.

## Production requirements

Before production: validate the Supabase migration/RPCs under restart and multi-replica load; implement device keypair enrollment and proof-of-possession; review encryption of sensitive command payloads at rest; produce Authenticode-signed agent/update artifacts and rollback; add rate and abuse controls; complete a threat model and external penetration test; test focus/input and Virtual HID behavior across a Windows matrix; configure short-lived TURN credentials; and define incident response and device revocation procedures.

Do not market the bridge as a universal solution for all PC games or enterprise apps. Compatibility is application-specific.
