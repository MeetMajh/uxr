# Legacy Windows-only acceptance test — Device Bridge 0.2.0

For current cross-platform Windows/macOS coverage, use [Device Bridge desktop-to-browser acceptance](device-bridge-desktop-to-browser-acceptance.md).

This is the first practical end-to-end acceptance target: Windows PC A executes a local application; PC B uses only a modern browser to view and operate the selected window. The application is not installed on PC B.

## Topology

- **PC A (host):** Windows 10/11 x64, UXR Windows Device Bridge installed, .NET 10 helper compiled, and optional compatible Virtual HID Driver installed for gamepad testing.
- **PC B (viewer):** current Chrome, Edge or Firefox; no copy of the streamed application is required.
- **UXR services:** HTTPS control-plane and browser app; Supabase storage for persistent device state; WebRTC signaling; STUN and TURN for networks requiring relay.

For the first test, use Notepad. Do not begin with a protected game, banking application or production accounting file.

## Server preparation

1. Configure `AUTH_MODE=oidc` for a real pilot identity provider (development auth is acceptable only for a local sandbox).
2. Configure `STORAGE_MODE=supabase`, `SUPABASE_URL` and the service-role key on the control-plane server only.
3. Apply migrations in order: `202612170001_uxr_core.sql`, `202612170002_uxr_device_bridge.sql`, `202612170003_uxr_device_bridge_runtime.sql`.
4. Configure `API_PUBLIC_ORIGIN` as the public HTTPS API origin, set the authorized `WEB_ORIGIN`, and configure TURN credentials for NAT traversal.
5. Start the control plane and web application. Verify `/healthz` reports `storageMode: supabase`.

## PC A — host setup

1. Build and install the signed or development Windows package using the Windows build instructions.
2. Open the organization's Device Bridge administration page on PC B or another admin browser and create a one-time pairing code.
3. On PC A, open UXR Device Bridge, enter the HTTPS API origin and pairing code, and pair the device. Confirm its heartbeat changes to online.
4. Start Notepad locally on PC A.
5. In Device Bridge, refresh the application library. Confirm Notepad appears with a pending approval state. Confirm the remote inventory contains metadata only; the executable path must remain on PC A.

## Organization approval

1. In the organization Device Bridge admin UI, select PC A.
2. Approve only the Notepad application record. Leave other applications pending or blocked.
3. Confirm the application status becomes approved on PC A after refreshing the local library.
4. Confirm a non-admin who does not own the host cannot approve or launch resources unless the organization permission model grants it.

## PC B — remote browser viewer

1. Open the Experience Studio in a browser on PC B.
2. Select **User-owned PC application**.
3. Select PC A as the execution device and Notepad as the approved application.
4. Start the session. PC A should receive a pending local request.
5. On PC A, explicitly click **Launch approved application** if requested. Confirm Notepad opens locally.
6. On PC A, select the exact Notepad window, keep audio capture disabled for this first test, and explicitly start capture.
7. On PC B, confirm the Notepad window appears inside the UXR player. Type into the player and verify the text appears in Notepad on PC A. Test pointer movement/clicks if enabled.
8. Stop from PC B, then verify the local agent reports the session ended and releases all pressed keys/buttons.

## Controller test (optional)

1. Connect a physical controller to PC B and confirm `navigator.getGamepads()` detects it in the browser.
2. Install the separately licensed and compatible Virtual HID Driver on PC A. Restart if required by its vendor.
3. Launch a controller test application/game on PC A and have the host open/select that window.
4. Run a UXR session and verify sticks, triggers, face buttons, bumpers and D-pad map to the virtual Xbox-compatible controller.
5. Disconnect the viewer controller and close the data channel. Verify the virtual controller returns to neutral (no held buttons or drift).

## Failure and recovery tests

- Disconnect PC A's network for less than the configured signaling recovery window, restore it, and verify the agent reconnects with a fresh host ticket.
- Close/reopen the Device Bridge process while a session is active. The agent should restore its session record, request recovery, and require the host user to select/authorize capture again.
- Reboot PC A; verify encrypted device pairing persists and the PC returns online after login.
- Revoke PC A from the admin UI; verify its device credential is rejected and its active session ends.
- Expire the session; verify the host stops streaming and all input is released.
- Start a second launch against PC A while the first is active; verify the control plane refuses a second active session.

## Acceptance criteria

The test passes only when all of the following are true:

1. Application runs on PC A and is not installed on PC B.
2. PC A explicitly authorizes its application window before streaming begins.
3. PC B sees and controls the selected app within the browser player.
4. App executable paths are not transmitted in inventory or exposed to PC B.
5. Only organization-approved application IDs can be requested for remote launch.
6. Unpair/revoke/expiry/transport failure all release remote input and terminate or safely recover the session.
7. If controller support is claimed, a real physical controller on PC B drives a virtual controller on PC A and disconnect sends a neutral state.

Record OS build, agent version, browser version, network type, RTT, ICE candidate type (host/srflx/relay), frame rate, input-to-display latency, app name, controller model and all failed steps. Do not call the product production-ready until this procedure is repeated across clean Windows systems and at least one TURN-relayed network.
