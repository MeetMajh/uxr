import test from "node:test";
import assert from "node:assert/strict";
import { DeviceBridgeRegistry } from "../src/device-bridge.js";
import type { Principal } from "@uxr/contracts";

const owner: Principal = { userId: "owner-1", organizationIds: ["org-1"], roles: ["organization_admin"], scopes: ["*"] };
const outsider: Principal = { userId: "outsider-1", organizationIds: ["org-1"], roles: [], scopes: [] };

test("pairing codes are one-time and device tokens are required", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Windows workstation");
  assert.equal(paired.device.platform, "windows");
  assert.equal(paired.device.status, "active");
  assert.ok(paired.deviceToken.length >= 40);
  assert.throws(() => registry.pair(code.pairingCode, "Second attempt"), /PAIRING_CODE_INVALID_OR_EXPIRED/);
  assert.throws(() => registry.authenticateDevice(undefined), /DEVICE_TOKEN_REQUIRED/);
});

test("paired devices become online through command-channel heartbeat", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Office PC");
  assert.equal(registry.list("org-1", owner)[0]?.online, false);
  registry.nextCommand(paired.deviceToken);
  assert.equal(registry.list("org-1", owner)[0]?.online, true);
  assert.equal(registry.getRunnableDevice("org-1", paired.device.deviceId, owner).deviceId, paired.device.deviceId);
  assert.throws(() => registry.getRunnableDevice("org-1", paired.device.deviceId, outsider), /DEVICE_ACCESS_FORBIDDEN/);
});

test("session commands remain leased until acknowledged and are cancellable", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Gaming PC");
  registry.nextCommand(paired.deviceToken);
  const command = {
    commandId: "command-1", type: "start-session" as const, deviceId: paired.device.deviceId,
    sessionId: "session-1", hostTicket: "one-time-host-ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example app", capture: "selected-window" as const },
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  };
  registry.enqueue(paired.device.deviceId, command);
  assert.equal(registry.nextCommand(paired.deviceToken).command?.commandId, "command-1");
  assert.equal(registry.nextCommand(paired.deviceToken).command?.commandId, "command-1");
  registry.acknowledge(paired.deviceToken, "command-1");
  assert.equal(registry.nextCommand(paired.deviceToken).command, undefined);
  assert.throws(() => registry.getRunnableDevice("org-1", paired.device.deviceId, owner), /DEVICE_BUSY/);
  registry.cancelSession("session-1");
  registry.enqueue(paired.device.deviceId, { ...command, commandId: "command-2", sessionId: "session-2" });
  registry.cancelSession("session-2");
  assert.equal(registry.nextCommand(paired.deviceToken).command, undefined);
});

test("revocation invalidates the device token and pending commands", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Lab PC");
  registry.nextCommand(paired.deviceToken);
  registry.enqueue(paired.device.deviceId, {
    commandId: "revoke-command", type: "start-session", deviceId: paired.device.deviceId,
    sessionId: "revoke-session", hostTicket: "short-lived-ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example app", capture: "selected-window" },
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  });
  assert.deepEqual(registry.revoke("org-1", paired.device.deviceId, owner), ["revoke-session"]);
  assert.throws(() => registry.authenticateDevice(paired.deviceToken), /DEVICE_NOT_AUTHORIZED/);
  assert.equal(registry.list("org-1", owner)[0]?.status, "revoked");
});


test("a device is single-session and can revoke itself", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Personal PC");
  registry.nextCommand(paired.deviceToken);
  const command = {
    commandId: "single-session", type: "start-session" as const, deviceId: paired.device.deviceId,
    sessionId: "session-busy", hostTicket: "short-lived-ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example app", capture: "selected-window" as const },
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  };
  registry.enqueue(paired.device.deviceId, command);
  assert.throws(() => registry.getRunnableDevice("org-1", paired.device.deviceId, owner), /DEVICE_BUSY/);
  assert.deepEqual(registry.revokeSelf(paired.deviceToken), { deviceId: paired.device.deviceId, sessionIds: ["session-busy"] });
  assert.throws(() => registry.authenticateDevice(paired.deviceToken), /DEVICE_NOT_AUTHORIZED/);
});

test("expired commands are surfaced so the control plane can fail abandoned sessions", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Session PC");
  registry.nextCommand(paired.deviceToken);
  registry.enqueue(paired.device.deviceId, {
    commandId: "expired-command", type: "start-session", deviceId: paired.device.deviceId,
    sessionId: "expired-session", hostTicket: "expired-ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example app", capture: "selected-window" },
    expiresAt: new Date(Date.now() - 1).toISOString()
  });
  assert.equal(registry.nextCommand(paired.deviceToken).expiredSessionId, "expired-session");
  assert.equal(registry.getRunnableDevice("org-1", paired.device.deviceId, owner).deviceId, paired.device.deviceId);
});


test("device reservation prevents overlapping session creation before command enqueue", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Shared workstation");
  registry.nextCommand(paired.deviceToken);
  const reservation = registry.reserveRunnableDevice("org-1", paired.device.deviceId, owner);
  assert.throws(() => registry.reserveRunnableDevice("org-1", paired.device.deviceId, owner), /DEVICE_BUSY/);
  assert.throws(() => registry.getRunnableDevice("org-1", paired.device.deviceId, owner), /DEVICE_BUSY/);
  registry.enqueue(paired.device.deviceId, {
    commandId: "reserved-command", type: "start-session", deviceId: paired.device.deviceId,
    sessionId: "reserved-session", hostTicket: "ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example", capture: "selected-window" },
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  }, reservation);
  assert.throws(() => registry.reserveRunnableDevice("org-1", paired.device.deviceId, owner), /DEVICE_BUSY/);
  registry.cancelSession("reserved-session");
  assert.doesNotThrow(() => registry.reserveRunnableDevice("org-1", paired.device.deviceId, owner));
});

test("expired session leases release a device that stopped heartbeating", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Remote PC");
  registry.nextCommand(paired.deviceToken);
  registry.enqueue(paired.device.deviceId, {
    commandId: "short-session", type: "start-session", deviceId: paired.device.deviceId,
    sessionId: "short-session-id", hostTicket: "ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example", capture: "selected-window" },
    expiresAt: new Date(Date.now() - 10).toISOString()
  });
  assert.doesNotThrow(() => registry.getRunnableDevice("org-1", paired.device.deviceId, owner));
});


test("acknowledging a host command does not release its longer session lease", async () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Workstation");
  registry.nextCommand(paired.deviceToken);
  registry.enqueue(paired.device.deviceId, {
    commandId: "short-ticket-long-session", type: "start-session", deviceId: paired.device.deviceId,
    sessionId: "leased-session", hostTicket: "ticket", apiOrigin: "https://api.example.test",
    signalingPath: "/v1/signaling", iceServers: [],
    resource: { resourceId: "resource-1", name: "Example", capture: "selected-window" },
    expiresAt: new Date(Date.now() + 30).toISOString(),
    sessionExpiresAt: new Date(Date.now() + 1500).toISOString()
  });
  registry.acknowledge(paired.deviceToken, "short-ticket-long-session");
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.throws(() => registry.getRunnableDevice("org-1", paired.device.deviceId, owner), /DEVICE_BUSY/);
  await new Promise((resolve) => setTimeout(resolve, 1450));
  assert.doesNotThrow(() => registry.getRunnableDevice("org-1", paired.device.deviceId, owner));
});

test("application inventory requires organization approval before local launch eligibility", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "Finance PC");
  const application = {
    applicationId: "winapp_0123456789abcdef01234567",
    name: "Example Accounting",
    publisher: "Example Publisher",
    version: "4.2.0",
    source: "registry" as const,
    launchKind: "executable" as const
  };
  const report = registry.reportInventory(paired.deviceToken, [application]);
  assert.equal(report.accepted, 1);
  assert.equal(registry.approvedApplications(paired.deviceToken).length, 0);
  assert.equal(registry.listApplications("org-1", paired.device.deviceId, owner)[0]?.authorization, "pending");
  assert.throws(() => registry.authorizeApplication("org-1", paired.device.deviceId, application.applicationId, "approved", outsider), /DEVICE_APPLICATION_APPROVAL_FORBIDDEN/);
  const deviceOwner: Principal = { userId: "device-owner", organizationIds: ["org-1"], roles: [], scopes: [] };
  const ownerCode = registry.createPairingCode(deviceOwner, "org-1");
  const ownerDevice = registry.pair(ownerCode.pairingCode, "Personal PC");
  registry.reportInventory(ownerDevice.deviceToken, [application]);
  assert.throws(() => registry.authorizeApplication("org-1", ownerDevice.device.deviceId, application.applicationId, "approved", deviceOwner), /DEVICE_APPLICATION_APPROVAL_FORBIDDEN/);
  registry.authorizeApplication("org-1", paired.device.deviceId, application.applicationId, "approved", owner);
  assert.equal(registry.isApplicationApproved(paired.device.deviceId, application.applicationId), true);
  assert.equal(registry.approvedApplications(paired.deviceToken)[0]?.applicationId, application.applicationId);
  registry.authorizeApplication("org-1", paired.device.deviceId, application.applicationId, "blocked", owner);
  assert.equal(registry.isApplicationApproved(paired.device.deviceId, application.applicationId), false);
});


test("macOS hosts pair as macOS and can report bundle applications for approval", () => {
  const registry = new DeviceBridgeRegistry();
  const code = registry.createPairingCode(owner, "org-1");
  const paired = registry.pair(code.pairingCode, "MacBook Pro", "macos");
  assert.equal(paired.device.platform, "macos");
  const app = {
    applicationId: "macapp_0123456789abcdef01234567",
    name: "TextEdit", publisher: "Apple", version: "1.0",
    source: "system-applications" as const, launchKind: "appbundle" as const
  };
  const report = registry.reportInventory(paired.deviceToken, [app]);
  assert.equal(report.accepted, 1);
  assert.equal(registry.approvedApplications(paired.deviceToken).length, 0);
  registry.authorizeApplication("org-1", paired.device.deviceId, app.applicationId, "approved", owner);
  assert.equal(registry.approvedApplications(paired.deviceToken)[0]?.applicationId, app.applicationId);
});
