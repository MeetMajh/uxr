import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Principal } from "@uxr/contracts";
import { config } from "./config.js";
import type { DeviceApplication, DeviceApplicationInput, DeviceBridgeStore, DeviceHostCommand, PairedDevice } from "./device-bridge.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const isAdmin = (principal: Principal) => principal.roles.includes("platform_admin") || principal.roles.includes("organization_admin");
const deviceFromRow = (row: Record<string, unknown>): PairedDevice => ({
  deviceId: String(row.id), organizationId: String(row.organization_id), userId: String(row.user_id),
  name: String(row.device_name), platform: row.platform === "macos" ? "macos" : "windows", status: row.status === "revoked" ? "revoked" : "active",
  createdAt: String(row.created_at), ...(row.last_seen_at ? { lastSeenAt: String(row.last_seen_at) } : {})
});
const applicationFromRow = (row: Record<string, unknown>): DeviceApplication => ({
  applicationId: String(row.application_id), name: String(row.name),
  ...(row.publisher ? { publisher: String(row.publisher) } : {}), ...(row.version ? { version: String(row.version) } : {}),
  source: row.source as DeviceApplication["source"], launchKind: row.launch_kind as DeviceApplication["launchKind"],
  discoveredAt: String(row.discovered_at), authorization: row.authorization as DeviceApplication["authorization"],
  ...(row.authorized_by ? { authorizedBy: String(row.authorized_by) } : {}), ...(row.authorized_at ? { authorizedAt: String(row.authorized_at) } : {})
});

/**
 * Durable device registry. The service-role client is server-only. Operations which
 * reserve, pair, enqueue and revoke are implemented as PostgreSQL RPC transactions
 * so multiple control-plane replicas cannot claim the same device or consume a code twice.
 */
export class SupabaseDeviceBridgeRegistry implements DeviceBridgeStore {
  private readonly client: SupabaseClient;
  constructor(client?: SupabaseClient) {
    this.client = client ?? createClient(config.supabaseUrl, config.supabaseServiceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  }
  private fail(prefix: string, error: { message: string }): never { throw new Error(`${prefix}:${error.message}`); }

  async createPairingCode(principal: Principal, organizationId: string): Promise<{ pairingCode: string; expiresAt: string }> {
    if (!principal.organizationIds.includes(organizationId)) throw new Error("DEVICE_ORGANIZATION_FORBIDDEN");
    const pairingCode = randomBytes(6).toString("hex").toUpperCase();
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const { error } = await this.client.from("uxr_device_pairing_codes").insert({
      code_hash: hash(pairingCode), organization_id: organizationId, user_id: principal.userId, expires_at: expiresAt
    });
    if (error) this.fail("DEVICE_PAIRING_CODE_CREATE_FAILED", error);
    return { pairingCode, expiresAt };
  }

  async pair(pairingCode: string, name: string, platform: "windows" | "macos" = "windows"): Promise<{ device: PairedDevice; deviceToken: string }> {
    const normalized = pairingCode.replace(/[^a-f0-9]/gi, "").toUpperCase();
    const cleanName = name.trim();
    if (!/^[A-F0-9]{12}$/.test(normalized) || !cleanName || cleanName.length > 100) throw new Error("INVALID_PAIRING_REQUEST");
    const deviceToken = randomBytes(32).toString("base64url");
    const { data, error } = await this.client.rpc("uxr_pair_device", {
      p_code_hash: hash(normalized), p_device_name: cleanName, p_token_hash: hash(deviceToken), p_platform: platform
    });
    if (error) this.fail("PAIRING_CODE_INVALID_OR_EXPIRED", error);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (!row?.id) throw new Error("DEVICE_PAIR_FAILED_NO_RECORD");
    return { device: deviceFromRow(row), deviceToken };
  }

  async authenticateDevice(token: string | undefined): Promise<PairedDevice> {
    if (!token || token.length < 32 || token.length > 256) throw new Error("DEVICE_TOKEN_REQUIRED");
    const tokenHash = hash(token);
    const { data, error } = await this.client.from("uxr_paired_devices")
      .select("id,organization_id,user_id,device_name,platform,status,created_at,last_seen_at")
      .eq("device_credential_hash", tokenHash).eq("status", "active").maybeSingle();
    if (error) this.fail("DEVICE_AUTHENTICATION_FAILED", error);
    if (!data) throw new Error("DEVICE_NOT_AUTHORIZED");
    const { error: heartbeatError } = await this.client.from("uxr_paired_devices").update({ last_seen_at: new Date().toISOString() }).eq("id", data.id);
    if (heartbeatError) this.fail("DEVICE_HEARTBEAT_FAILED", heartbeatError);
    return deviceFromRow({ ...data, last_seen_at: new Date().toISOString() } as Record<string, unknown>);
  }

  async list(organizationId: string, principal: Principal): Promise<Array<PairedDevice & { online: boolean }>> {
    if (!principal.organizationIds.includes(organizationId)) throw new Error("DEVICE_ORGANIZATION_FORBIDDEN");
    let query = this.client.from("uxr_paired_devices")
      .select("id,organization_id,user_id,device_name,platform,status,created_at,last_seen_at")
      .eq("organization_id", organizationId).order("created_at", { ascending: false });
    if (!isAdmin(principal)) query = query.eq("user_id", principal.userId);
    const { data, error } = await query;
    if (error) this.fail("DEVICE_LIST_FAILED", error);
    const now = Date.now();
    return (data ?? []).map((row: Record<string, unknown>) => {
      const device = deviceFromRow(row as Record<string, unknown>);
      return { ...device, online: device.status === "active" && !!device.lastSeenAt && now - Date.parse(device.lastSeenAt) < 45_000 };
    });
  }

  async reportInventory(token: string | undefined, input: DeviceApplicationInput[]): Promise<{ accepted: number; pending: number; approved: number }> {
    if (!token || token.length < 32 || token.length > 256) throw new Error("DEVICE_TOKEN_REQUIRED");
    if (!Array.isArray(input) || input.length > 500) throw new Error("DEVICE_INVENTORY_INVALID");
    const seen = new Set<string>();
    for (const raw of input) {
      if (!raw || !/^(winapp|macapp)_[a-f0-9]{24}$/.test(raw.applicationId) || typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 120 ||
          (raw.publisher !== undefined && (typeof raw.publisher !== "string" || raw.publisher.length > 160)) ||
          (raw.version !== undefined && (typeof raw.version !== "string" || raw.version.length > 60)) ||
          !["start-menu", "windows-apps-folder", "registry", "applications-directory", "system-applications", "other"].includes(raw.source) || !["executable", "appsfolder", "appbundle"].includes(raw.launchKind)) {
        throw new Error("DEVICE_INVENTORY_INVALID");
      }
      seen.add(raw.applicationId);
    }
    const { data, error } = await this.client.rpc("uxr_report_device_inventory", { p_token_hash: hash(token), p_applications: input });
    if (error) this.fail("DEVICE_INVENTORY_SYNC_FAILED", error);
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (!row) throw new Error("DEVICE_INVENTORY_SYNC_FAILED_NO_RESULT");
    return { accepted: Number(row.accepted ?? seen.size), pending: Number(row.pending ?? 0), approved: Number(row.approved ?? 0) };
  }

  async listApplications(organizationId: string, deviceId: string, principal: Principal): Promise<DeviceApplication[]> {
    await this.authorizeDeviceForManagement(organizationId, deviceId, principal);
    const { data, error } = await this.client.from("uxr_device_applications").select("*").eq("device_id", deviceId).order("name");
    if (error) this.fail("DEVICE_APPLICATION_LIST_FAILED", error);
    return (data ?? []).map((row: Record<string, unknown>) => applicationFromRow(row));
  }

  async authorizeApplication(organizationId: string, deviceId: string, applicationId: string,
    status: "approved" | "blocked", principal: Principal): Promise<DeviceApplication> {
    if (!principal.roles.includes("platform_admin") && !principal.roles.includes("organization_admin") && !principal.scopes.includes("resources:write") && !principal.scopes.includes("*")) {
      throw new Error("DEVICE_APPLICATION_APPROVAL_FORBIDDEN");
    }
    await this.authorizeDeviceForManagement(organizationId, deviceId, principal);
    const { data, error } = await this.client.from("uxr_device_applications").update({
      authorization: status, authorized_by: status === "approved" ? principal.userId : null,
      authorized_at: status === "approved" ? new Date().toISOString() : null
    }).eq("device_id", deviceId).eq("application_id", applicationId).select("*").maybeSingle();
    if (error) this.fail("DEVICE_APPLICATION_AUTHORIZE_FAILED", error);
    if (!data) throw new Error("DEVICE_APPLICATION_NOT_FOUND");
    return applicationFromRow(data as Record<string, unknown>);
  }

  async approvedApplications(token: string | undefined): Promise<DeviceApplication[]> {
    const device = await this.authenticateDevice(token);
    const { data, error } = await this.client.from("uxr_device_applications").select("*")
      .eq("device_id", device.deviceId).eq("authorization", "approved").order("name");
    if (error) this.fail("DEVICE_APPROVED_APPLICATIONS_FAILED", error);
    return (data ?? []).map((row: Record<string, unknown>) => applicationFromRow(row));
  }

  async isApplicationApproved(deviceId: string, applicationId: string): Promise<boolean> {
    const { data, error } = await this.client.from("uxr_device_applications").select("application_id")
      .eq("device_id", deviceId).eq("application_id", applicationId).eq("authorization", "approved").maybeSingle();
    if (error) this.fail("DEVICE_APPLICATION_AUTHORIZATION_CHECK_FAILED", error);
    return !!data;
  }

  async ownsActiveSession(token: string | undefined, sessionId: string): Promise<{ deviceId: string; organizationId: string; userId: string; expiresAt: number }> {
    const device = await this.authenticateDevice(token);
    const { data, error } = await this.client.from("uxr_device_leases").select("expires_at")
      .eq("device_id", device.deviceId).eq("session_id", sessionId).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) this.fail("DEVICE_SESSION_LEASE_READ_FAILED", error);
    if (!data) throw new Error("DEVICE_SESSION_NOT_ACTIVE");
    return { deviceId: device.deviceId, organizationId: device.organizationId, userId: device.userId, expiresAt: Date.parse(data.expires_at) };
  }

  async getRunnableDevice(organizationId: string, deviceId: string, principal: Principal): Promise<PairedDevice> {
    const device = await this.authorizeDeviceForManagement(organizationId, deviceId, principal);
    if (!device.lastSeenAt || Date.now() - Date.parse(device.lastSeenAt) >= 45_000) throw new Error("DEVICE_OFFLINE");
    const { data, error } = await this.client.from("uxr_device_leases").select("session_id").eq("device_id", deviceId).gt("expires_at", new Date().toISOString()).limit(1);
    if (error) this.fail("DEVICE_LEASE_CHECK_FAILED", error);
    const { data: reservation, error: reservationError } = await this.client.from("uxr_paired_devices").select("reservation_id,reservation_expires_at").eq("id", deviceId).maybeSingle();
    if (reservationError) this.fail("DEVICE_RESERVATION_CHECK_FAILED", reservationError);
    if ((data ?? []).length || (reservation?.reservation_id && Date.parse(reservation.reservation_expires_at) > Date.now())) throw new Error("DEVICE_BUSY");
    return device;
  }

  async reserveRunnableDevice(organizationId: string, deviceId: string, principal: Principal): Promise<string> {
    if (!principal.organizationIds.includes(organizationId)) throw new Error("DEVICE_ORGANIZATION_FORBIDDEN");
    const reservationId = randomUUID();
    const { data, error } = await this.client.rpc("uxr_reserve_device", {
      p_device_id: deviceId, p_organization_id: organizationId, p_user_id: principal.userId,
      p_is_admin: isAdmin(principal), p_reservation_id: reservationId
    });
    if (error) this.fail("DEVICE_RESERVATION_FAILED", error);
    if (data !== true) throw new Error("DEVICE_BUSY_OR_UNAVAILABLE");
    return reservationId;
  }

  async releaseReservation(deviceId: string, reservationId: string | undefined): Promise<void> {
    if (!reservationId) return;
    const { error } = await this.client.rpc("uxr_release_device_reservation", { p_device_id: deviceId, p_reservation_id: reservationId });
    if (error) this.fail("DEVICE_RESERVATION_RELEASE_FAILED", error);
  }

  async enqueue(deviceId: string, command: DeviceHostCommand, reservationId?: string): Promise<void> {
    if (!reservationId) throw new Error("DEVICE_RESERVATION_REQUIRED");
    const { error } = await this.client.rpc("uxr_enqueue_device_command", {
      p_device_id: deviceId, p_reservation_id: reservationId, p_command_id: command.commandId,
      p_session_id: command.sessionId, p_command_type: command.type, p_payload: command,
      p_command_expires_at: command.expiresAt,
      p_session_expires_at: command.sessionExpiresAt ?? command.expiresAt
    });
    if (error) this.fail("DEVICE_COMMAND_ENQUEUE_FAILED", error);
  }

  async nextCommand(token: string | undefined): Promise<{ command?: DeviceHostCommand; expiredSessionId?: string; deviceId: string }> {
    if (!token || token.length < 32 || token.length > 256) throw new Error("DEVICE_TOKEN_REQUIRED");
    const { data, error } = await this.client.rpc("uxr_next_device_command", { p_token_hash: hash(token) });
    if (error) this.fail("DEVICE_COMMAND_POLL_FAILED", error);
    const result = data as Record<string, unknown> | null;
    if (!result || typeof result.device_id !== "string") throw new Error("DEVICE_NOT_AUTHORIZED");
    const command = result.command && typeof result.command === "object" ? result.command as DeviceHostCommand : undefined;
    return { deviceId: result.device_id, ...(command ? { command } : {}), ...(typeof result.expired_session_id === "string" ? { expiredSessionId: result.expired_session_id } : {}) };
  }

  async acknowledge(token: string | undefined, commandId: string): Promise<void> {
    if (!token || token.length < 32 || token.length > 256) throw new Error("DEVICE_TOKEN_REQUIRED");
    const { data, error } = await this.client.rpc("uxr_ack_device_command", { p_token_hash: hash(token), p_command_id: commandId });
    if (error) this.fail("DEVICE_COMMAND_ACK_FAILED", error);
    if (data !== true) throw new Error("DEVICE_COMMAND_NOT_FOUND");
  }

  async cancelSession(sessionId: string): Promise<void> {
    const { error } = await this.client.rpc("uxr_cancel_device_session", { p_session_id: sessionId });
    if (error) this.fail("DEVICE_SESSION_CANCEL_FAILED", error);
  }

  async revoke(organizationId: string, deviceId: string, principal: Principal): Promise<string[]> {
    if (!principal.organizationIds.includes(organizationId)) throw new Error("DEVICE_ORGANIZATION_FORBIDDEN");
    const { data, error } = await this.client.rpc("uxr_revoke_device", {
      p_device_id: deviceId, p_organization_id: organizationId, p_user_id: principal.userId, p_is_admin: isAdmin(principal)
    });
    if (error) this.fail("DEVICE_REVOKE_FAILED", error);
    return Array.isArray(data) ? data.map(String) : [];
  }

  async revokeSelf(token: string | undefined): Promise<{ deviceId: string; sessionIds: string[] }> {
    if (!token || token.length < 32 || token.length > 256) throw new Error("DEVICE_TOKEN_REQUIRED");
    const { data, error } = await this.client.rpc("uxr_revoke_self_device", { p_token_hash: hash(token) });
    if (error) this.fail("DEVICE_SELF_REVOKE_FAILED", error);
    const result = data as Record<string, unknown> | null;
    if (!result || typeof result.device_id !== "string") throw new Error("DEVICE_NOT_AUTHORIZED");
    return { deviceId: result.device_id, sessionIds: Array.isArray(result.session_ids) ? result.session_ids.map(String) : [] };
  }

  private async authorizeDeviceForManagement(organizationId: string, deviceId: string, principal: Principal): Promise<PairedDevice> {
    if (!principal.organizationIds.includes(organizationId)) throw new Error("DEVICE_ORGANIZATION_FORBIDDEN");
    let query = this.client.from("uxr_paired_devices").select("id,organization_id,user_id,device_name,platform,status,created_at,last_seen_at")
      .eq("id", deviceId).eq("organization_id", organizationId).eq("status", "active");
    if (!isAdmin(principal)) query = query.eq("user_id", principal.userId);
    const { data, error } = await query.maybeSingle();
    if (error) this.fail("DEVICE_MANAGEMENT_AUTHORIZATION_FAILED", error);
    if (!data) throw new Error("DEVICE_NOT_FOUND_OR_FORBIDDEN");
    return deviceFromRow(data as Record<string, unknown>);
  }
}
