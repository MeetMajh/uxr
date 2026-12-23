import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Principal, ResourceManifest } from "@uxr/contracts";

export interface PairedDevice {
  deviceId: string;
  organizationId: string;
  userId: string;
  name: string;
  platform: "windows" | "macos";
  status: "active" | "revoked";
  createdAt: string;
  lastSeenAt?: string;
}
export interface DeviceApplication {
  applicationId: string;
  name: string;
  publisher?: string;
  version?: string;
  source: "start-menu" | "windows-apps-folder" | "registry" | "applications-directory" | "system-applications" | "other";
  launchKind: "executable" | "appsfolder" | "appbundle";
  discoveredAt: string;
  authorization: "pending" | "approved" | "blocked";
  authorizedBy?: string;
  authorizedAt?: string;
}
export interface DeviceApplicationInput {
  applicationId: string;
  name: string;
  publisher?: string;
  version?: string;
  source: "start-menu" | "windows-apps-folder" | "registry" | "applications-directory" | "system-applications" | "other";
  launchKind: "executable" | "appsfolder" | "appbundle";
}

export type MaybePromise<T> = T | Promise<T>;

export interface DeviceBridgeStore {
  createPairingCode(principal: Principal, organizationId: string): MaybePromise<{ pairingCode: string; expiresAt: string }>;
  pair(pairingCode: string, name: string, platform?: "windows" | "macos"): MaybePromise<{ device: PairedDevice; deviceToken: string }>;
  authenticateDevice(token: string | undefined): MaybePromise<PairedDevice>;
  list(organizationId: string, principal: Principal): MaybePromise<Array<PairedDevice & { online: boolean }>>;
  reportInventory(token: string | undefined, input: DeviceApplicationInput[]): MaybePromise<{ accepted: number; pending: number; approved: number }>;
  listApplications(organizationId: string, deviceId: string, principal: Principal): MaybePromise<DeviceApplication[]>;
  authorizeApplication(organizationId: string, deviceId: string, applicationId: string, status: "approved" | "blocked", principal: Principal): MaybePromise<DeviceApplication>;
  approvedApplications(token: string | undefined): MaybePromise<DeviceApplication[]>;
  isApplicationApproved(deviceId: string, applicationId: string): MaybePromise<boolean>;
  ownsActiveSession(token: string | undefined, sessionId: string): MaybePromise<{ deviceId: string; organizationId: string; userId: string; expiresAt: number }>;
  getRunnableDevice(organizationId: string, deviceId: string, principal: Principal): MaybePromise<PairedDevice>;
  reserveRunnableDevice(organizationId: string, deviceId: string, principal: Principal): MaybePromise<string>;
  releaseReservation(deviceId: string, reservationId: string | undefined): MaybePromise<void>;
  enqueue(deviceId: string, command: DeviceHostCommand, reservationId?: string): MaybePromise<void>;
  nextCommand(token: string | undefined): MaybePromise<{ command?: DeviceHostCommand; expiredSessionId?: string; deviceId: string }>;
  acknowledge(token: string | undefined, commandId: string): MaybePromise<void>;
  cancelSession(sessionId: string): MaybePromise<void>;
  revoke(organizationId: string, deviceId: string, principal: Principal): MaybePromise<string[]>;
  revokeSelf(token: string | undefined): MaybePromise<{ deviceId: string; sessionIds: string[] }>;
}
export interface DeviceHostCommand {
  commandId: string;
  type: "start-session";
  deviceId: string;
  sessionId: string;
  hostTicket: string;
  apiOrigin: string;
  signalingPath: string;
  iceServers: RTCIceServer[];
  resource: { resourceId: string; name: string; capture: "selected-window" };
  /** Optional local application ID. The agent must re-check its local launch map and current authorization before launching. */
  launchApplicationId?: string;
  expiresAt: string;
  /** Session lifetime remains distinct from the shorter host-ticket command lease. */
  sessionExpiresAt?: string;
}
interface PairCode { hash: string; organizationId: string; userId: string; expiresAt: number }
interface DeviceRecord extends PairedDevice {
  tokenHash: string;
  commands: DeviceHostCommand[];
  activeSessionIds: Map<string, number>;
  applications: Map<string, DeviceApplication>;
  reservationId?: string;
  reservationExpiresAt?: number;
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const equalHash = (a: string, b: string) => {
  const left = Buffer.from(a, "hex"); const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Development registry. Production deployments must replace this in-memory store
 * with a transactional database/Redis implementation before running multiple replicas.
 */
export class DeviceBridgeRegistry implements DeviceBridgeStore {
  private readonly pairCodes = new Map<string, PairCode>();
  private readonly devices = new Map<string, DeviceRecord>();

  createPairingCode(principal: Principal, organizationId: string): { pairingCode: string; expiresAt: string } {
    if (!principal.organizationIds.includes(organizationId)) throw new Error("DEVICE_ORGANIZATION_FORBIDDEN");
    for (const [key, value] of this.pairCodes) if (value.expiresAt < Date.now()) this.pairCodes.delete(key);
    const pairingCode = randomBytes(6).toString("hex").toUpperCase();
    const expiresAt = Date.now() + 5 * 60_000;
    this.pairCodes.set(hash(pairingCode), { hash: hash(pairingCode), organizationId, userId: principal.userId, expiresAt });
    return { pairingCode, expiresAt: new Date(expiresAt).toISOString() };
  }

  pair(pairingCode: string, name: string, platform: "windows" | "macos" = "windows"): { device: PairedDevice; deviceToken: string } {
    const normalized = pairingCode.replace(/[^a-f0-9]/gi, "").toUpperCase();
    if (!/^[A-F0-9]{12}$/.test(normalized) || !name.trim() || name.trim().length > 100) throw new Error("INVALID_PAIRING_REQUEST");
    const codeHash = hash(normalized);
    const code = this.pairCodes.get(codeHash);
    if (!code || code.expiresAt < Date.now() || !equalHash(code.hash, codeHash)) throw new Error("PAIRING_CODE_INVALID_OR_EXPIRED");
    this.pairCodes.delete(codeHash);
    const deviceToken = randomBytes(32).toString("base64url");
    const deviceId = `dev_${randomBytes(12).toString("hex")}`;
    const device: DeviceRecord = {
      deviceId, organizationId: code.organizationId, userId: code.userId,
      name: name.trim(), platform, status: "active",
      createdAt: new Date().toISOString(), tokenHash: hash(deviceToken), commands: [], activeSessionIds: new Map(), applications: new Map()
    };
    this.devices.set(deviceId, device);
    return { device: this.publicDevice(device), deviceToken };
  }

  authenticateDevice(token: string | undefined): DeviceRecord {
    if (!token || token.length < 32 || token.length > 256) throw new Error("DEVICE_TOKEN_REQUIRED");
    const tokenHash = hash(token);
    const device = [...this.devices.values()].find((item) => equalHash(item.tokenHash, tokenHash));
    if (!device || device.status !== "active") throw new Error("DEVICE_NOT_AUTHORIZED");
    device.lastSeenAt = new Date().toISOString();
    return device;
  }

  list(organizationId: string, principal: Principal): Array<PairedDevice & { online: boolean }> {
    return [...this.devices.values()]
      .filter((device) => device.organizationId === organizationId && (device.userId === principal.userId || principal.roles.includes("platform_admin") || principal.roles.includes("organization_admin")))
      .map((device) => ({ ...this.publicDevice(device), online: this.isOnline(device) }));
  }


  reportInventory(deviceToken: string | undefined, input: DeviceApplicationInput[]): { accepted: number; pending: number; approved: number } {
    const device = this.authenticateDevice(deviceToken);
    if (!Array.isArray(input) || input.length > 500) throw new Error("DEVICE_INVENTORY_INVALID");
    const seen = new Set<string>();
    for (const raw of input) {
      if (!raw || typeof raw !== "object" || !/^(winapp|macapp)_[a-f0-9]{24}$/.test(raw.applicationId) ||
          typeof raw.name !== "string" || raw.name.trim().length < 1 || raw.name.length > 120 ||
          !["start-menu", "windows-apps-folder", "registry", "applications-directory", "system-applications", "other"].includes(raw.source) ||
          !["executable", "appsfolder", "appbundle"].includes(raw.launchKind)) throw new Error("DEVICE_INVENTORY_INVALID");
      if (seen.has(raw.applicationId)) continue;
      seen.add(raw.applicationId);
      const previous = device.applications.get(raw.applicationId);
      device.applications.set(raw.applicationId, {
        applicationId: raw.applicationId,
        name: raw.name.trim(),
        ...(typeof raw.publisher === "string" ? { publisher: raw.publisher.slice(0, 160) } : {}),
        ...(typeof raw.version === "string" ? { version: raw.version.slice(0, 60) } : {}),
        source: raw.source,
        launchKind: raw.launchKind,
        discoveredAt: new Date().toISOString(),
        authorization: previous?.authorization ?? "pending",
        ...(previous?.authorizedBy ? { authorizedBy: previous.authorizedBy } : {}),
        ...(previous?.authorizedAt ? { authorizedAt: previous.authorizedAt } : {})
      });
    }
    // Missing applications are retained but are no longer marked launchable by the
    // client because authorization sync includes only current inventory entries.
    const apps = [...device.applications.values()];
    return { accepted: seen.size, pending: apps.filter(x => x.authorization === "pending").length, approved: apps.filter(x => x.authorization === "approved").length };
  }

  listApplications(organizationId: string, deviceId: string, principal: Principal): DeviceApplication[] {
    const device = this.authorizeDeviceForManagement(organizationId, deviceId, principal);
    return [...device.applications.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  authorizeApplication(organizationId: string, deviceId: string, applicationId: string,
    status: "approved" | "blocked", principal: Principal): DeviceApplication {
    if (!principal.roles.includes("platform_admin") && !principal.roles.includes("organization_admin") && !principal.scopes.includes("resources:write") && !principal.scopes.includes("*")) {
      throw new Error("DEVICE_APPLICATION_APPROVAL_FORBIDDEN");
    }
    const device = this.authorizeDeviceForManagement(organizationId, deviceId, principal);
    const current = device.applications.get(applicationId);
    if (!current) throw new Error("DEVICE_APPLICATION_NOT_FOUND");
    const updated: DeviceApplication = { ...current, authorization: status,
      ...(status === "approved" ? { authorizedBy: principal.userId, authorizedAt: new Date().toISOString() } : { authorizedBy: undefined, authorizedAt: undefined }) };
    device.applications.set(applicationId, updated);
    return updated;
  }

  approvedApplications(deviceToken: string | undefined): DeviceApplication[] {
    const device = this.authenticateDevice(deviceToken);
    return [...device.applications.values()].filter(x => x.authorization === "approved");
  }

  isApplicationApproved(deviceId: string, applicationId: string): boolean {
    const device = this.devices.get(deviceId);
    return !!device && device.status === "active" && device.applications.get(applicationId)?.authorization === "approved";
  }

  ownsActiveSession(deviceToken: string | undefined, sessionId: string): { deviceId: string; organizationId: string; userId: string; expiresAt: number } {
    const device = this.authenticateDevice(deviceToken);
    const expiresAt = device.activeSessionIds.get(sessionId);
    if (!expiresAt || expiresAt <= Date.now()) throw new Error("DEVICE_SESSION_NOT_ACTIVE");
    return { deviceId: device.deviceId, organizationId: device.organizationId, userId: device.userId, expiresAt };
  }

  private authorizeDeviceForManagement(organizationId: string, deviceId: string, principal: Principal): DeviceRecord {
    const device = this.devices.get(deviceId);
    if (!device || device.organizationId !== organizationId || device.status !== "active") throw new Error("DEVICE_NOT_FOUND");
    if (device.userId !== principal.userId && !principal.roles.includes("platform_admin") && !principal.roles.includes("organization_admin")) throw new Error("DEVICE_ACCESS_FORBIDDEN");
    return device;
  }

  getRunnableDevice(organizationId: string, deviceId: string, principal: Principal): PairedDevice {
    const device = this.authorizeRunnableDevice(organizationId, deviceId, principal);
    if (device.activeSessionIds.size > 0 || device.reservationId) throw new Error("DEVICE_BUSY");
    return this.publicDevice(device);
  }

  /** Atomically reserves a paired host before any asynchronous session provisioning begins. */
  reserveRunnableDevice(organizationId: string, deviceId: string, principal: Principal): string {
    const device = this.authorizeRunnableDevice(organizationId, deviceId, principal);
    if (device.activeSessionIds.size > 0 || device.reservationId) throw new Error("DEVICE_BUSY");
    const reservationId = randomBytes(16).toString("hex");
    device.reservationId = reservationId;
    device.reservationExpiresAt = Date.now() + 120_000;
    return reservationId;
  }

  releaseReservation(deviceId: string, reservationId: string | undefined): void {
    if (!reservationId) return;
    const device = this.devices.get(deviceId);
    if (device?.reservationId === reservationId) { device.reservationId = undefined; device.reservationExpiresAt = undefined; }
  }

  private authorizeRunnableDevice(organizationId: string, deviceId: string, principal: Principal): DeviceRecord {
    const device = this.devices.get(deviceId);
    if (!device || device.organizationId !== organizationId || device.status !== "active") throw new Error("DEVICE_NOT_FOUND_OR_REVOKED");
    if (device.userId !== principal.userId && !principal.roles.includes("platform_admin") && !principal.roles.includes("organization_admin")) throw new Error("DEVICE_ACCESS_FORBIDDEN");
    this.purgeExpiredSessions(device);
    if (!this.isOnline(device)) throw new Error("DEVICE_OFFLINE");
    return device;
  }

  enqueue(deviceId: string, command: DeviceHostCommand, reservationId?: string): void {
    const device = this.devices.get(deviceId);
    if (!device || device.status !== "active") throw new Error("DEVICE_NOT_AVAILABLE");
    if (!this.isOnline(device)) throw new Error("DEVICE_OFFLINE");
    this.purgeExpiredSessions(device);
    if (device.reservationId && device.reservationId !== reservationId) throw new Error("DEVICE_BUSY");
    if (reservationId && device.reservationId !== reservationId) throw new Error("DEVICE_RESERVATION_LOST");
    if (device.activeSessionIds.size > 0) throw new Error("DEVICE_BUSY");
    device.reservationId = undefined;
    device.reservationExpiresAt = undefined;
    device.commands.push(command);
    device.activeSessionIds.set(command.sessionId, Date.parse(command.sessionExpiresAt ?? command.expiresAt));
  }

  nextCommand(deviceToken: string | undefined): { command?: DeviceHostCommand; expiredSessionId?: string; deviceId: string } {
    const device = this.authenticateDevice(deviceToken);
    // Keep the command leased until explicit acknowledgement; reconnects can retry it.
    const command = device.commands[0];
    if (command && Date.parse(command.expiresAt) <= Date.now()) {
      device.commands.shift(); device.activeSessionIds.delete(command.sessionId);
      return { deviceId: device.deviceId, expiredSessionId: command.sessionId };
    }
    return { deviceId: device.deviceId, ...(command ? { command } : {}) };
  }

  acknowledge(deviceToken: string | undefined, commandId: string): void {
    const device = this.authenticateDevice(deviceToken);
    const index = device.commands.findIndex((command) => command.commandId === commandId);
    if (index < 0) throw new Error("DEVICE_COMMAND_NOT_FOUND");
    device.commands.splice(index, 1);
  }

  cancelSession(sessionId: string): void {
    for (const device of this.devices.values()) {
      device.commands = device.commands.filter((command) => command.sessionId !== sessionId);
      device.activeSessionIds.delete(sessionId);
    }
  }

  revoke(organizationId: string, deviceId: string, principal: Principal): string[] {
    const device = this.devices.get(deviceId);
    if (!device || device.organizationId !== organizationId) throw new Error("DEVICE_NOT_FOUND");
    if (device.userId !== principal.userId && !principal.roles.includes("platform_admin") && !principal.roles.includes("organization_admin")) throw new Error("DEVICE_ACCESS_FORBIDDEN");
    return this.revokeRecord(device);
  }

  revokeSelf(deviceToken: string | undefined): { deviceId: string; sessionIds: string[] } {
    const device = this.authenticateDevice(deviceToken);
    return { deviceId: device.deviceId, sessionIds: this.revokeRecord(device) };
  }

  private revokeRecord(device: DeviceRecord): string[] {
    device.status = "revoked";
    device.commands.length = 0;
    const active = [...device.activeSessionIds.keys()];
    device.activeSessionIds.clear();
    device.reservationId = undefined;
    device.reservationExpiresAt = undefined;
    return active;
  }

  private purgeExpiredSessions(device: DeviceRecord): void {
    const now = Date.now();
    if (device.reservationId && (device.reservationExpiresAt ?? 0) <= now) {
      device.reservationId = undefined;
      device.reservationExpiresAt = undefined;
    }
    for (const [sessionId, expiresAt] of device.activeSessionIds) {
      if (expiresAt <= now) {
        device.activeSessionIds.delete(sessionId);
        device.commands = device.commands.filter((command) => command.sessionId !== sessionId);
      }
    }
  }
  private isOnline(device: DeviceRecord): boolean {
    return device.status === "active" && !!device.lastSeenAt && Date.now() - Date.parse(device.lastSeenAt) < 45_000;
  }
  private publicDevice(device: DeviceRecord): PairedDevice {
    const { tokenHash: _tokenHash, commands: _commands, activeSessionIds: _activeSessionIds, reservationId: _reservationId, reservationExpiresAt: _reservationExpiresAt, ...safe } = device;
    return safe;
  }
}

export function validateDeviceResource(resource: ResourceManifest): void {
  if (resource.execution.adapter !== "device-bridge" || !["windows", "macos"].includes(resource.execution.runtime)) throw new Error("DEVICE_BRIDGE_RESOURCE_MISMATCH");
  if (resource.rights.basis !== "user_authorized_device" && resource.rights.basis !== "customer_license" && resource.rights.basis !== "publisher_license" && resource.rights.basis !== "original_content") {
    throw new Error("DEVICE_BRIDGE_RIGHTS_BASIS_NOT_ALLOWED");
  }
}
