/**
 * Universal Experience Runtime (UXR) public contracts.
 * This package intentionally contains no MAJH, cloud-vendor, or app-vendor assumptions.
 */

export type ResourceType =
  | "game"
  | "business_application"
  | "browser_application"
  | "remote_workspace"
  | "conference"
  | "workshop"
  | "broadcast"
  | "immersive_experience";

export type RuntimeKind =
  | "browser"
  | "windows"
  | "linux"
  | "macos"
  | "android"
  | "ios_device"
  | "console"
  | "physical_device"
  | "provider_managed";

export type AdapterKey =
  | "browser-peer"
  | "device-bridge"
  | "cloud-runtime"
  | "android-runtime"
  | "console-bridge"
  | "browser-session"
  | "native-integration"
  | "conference-media";

export type DeliveryMode = "interactive" | "broadcast" | "hybrid" | "api";
export type TransportKind = "webrtc" | "sfu" | "hls" | "websocket" | "https";
export type InputKind = "keyboard" | "pointer" | "touch" | "gamepad" | "microphone" | "camera" | "file" | "xr_pose" | "xr_controller";
export type RightsStatus = "approved" | "pending_review" | "restricted" | "rejected";
export type RightsBasis =
  | "original_content"
  | "public_domain"
  | "publisher_license"
  | "customer_license"
  | "user_authorized_device"
  | "api_authorization"
  | "other_documented_permission";

export interface ResourceManifest {
  schemaVersion: "1.0";
  resourceId: string;
  name: string;
  description: string;
  resourceType: ResourceType;
  tags: string[];
  owner?: { organizationId?: string; publisher?: string; supportUrl?: string };
  execution: {
    adapter: AdapterKey;
    runtime: RuntimeKind;
    profile: string;
    launchConfiguration?: Record<string, unknown>;
  };
  delivery: {
    mode: DeliveryMode;
    transports: TransportKind[];
    targetFrameRate?: number;
    maxParticipants?: number;
    spectatorMode?: boolean;
  };
  interaction: {
    inputs: InputKind[];
    clipboard: "disabled" | "text_only" | "full";
    fileTransfer: boolean;
    recording: "disabled" | "consent_required" | "allowed";
  };
  rights: {
    status: RightsStatus;
    basis: RightsBasis;
    evidenceReference?: string;
    reviewedAt?: string;
    territoryAllowlist?: string[];
  };
  availability: "available" | "planned" | "disabled";
  metadata?: Record<string, unknown>;
}

export interface Principal {
  userId: string;
  organizationIds: string[];
  roles: string[];
  scopes: string[];
  issuer?: string;
}

export type SessionStatus =
  | "provisioning"
  | "awaiting_host"
  | "connecting"
  | "active"
  | "stopping"
  | "ended"
  | "failed";

export interface ExperienceSession {
  id: string;
  organizationId: string;
  resourceId: string;
  adapter: AdapterKey;
  deliveryAdapterId: string;
  status: SessionStatus;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  endedAt?: string;
  providerSessionId?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateSessionRequest {
  resourceId: string;
  /** Required when execution.adapter is device-bridge. */
  deviceId?: string;
  /** Installed application approved for a selected paired Windows device. */
  applicationId?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateSessionResponse {
  session: ExperienceSession;
  /** Present only when a browser-hosted execution session is used. Device agents receive their ticket through the authenticated command channel. */
  hostTicket?: string;
  playerTicket: string;
  signalingPath: string;
  hostLaunchUrl?: string;
  connectionMode?: "browser-peer" | "device-agent" | "provider-sdk" | "api-only" | "sfu-room";
  providerConfiguration?: Record<string, unknown>;
  iceServers: RTCIceServer[];
  deliveryAdapterId?: string;
  delivery: ResourceManifest["delivery"];
  interaction: ResourceManifest["interaction"];
}

export interface ExecutionCapabilities {
  runtimes: RuntimeKind[];
  interactive: boolean;
  broadcast: boolean;
  inputs: InputKind[];
  maxParticipants: number;
  status: "ready" | "not_configured" | "unavailable";
  notes?: string[];
}

export interface ExecutionStartRequest {
  session: ExperienceSession;
  resource: ResourceManifest;
  principal: Principal;
}

export interface ExecutionStartResult {
  providerSessionId: string;
  connectionMode: "browser-peer" | "device-agent" | "provider-sdk" | "api-only" | "sfu-room";
  hostRequired: boolean;
  clientConfiguration?: Record<string, unknown>;
}

export interface SignalMessage {
  type: "offer" | "answer" | "ice" | "host-ready" | "peer-disconnected" | "session-ended" | "error";
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  message?: string;
}

export type InputEnvelope =
  | { version: 1; type: "key_state"; keys: string[]; sentAt: number }
  | { version: 1; type: "pointer"; x: number; y: number; buttons: number; sentAt: number }
  | { version: 1; type: "desktop_key"; code: string; pressed: boolean; shift: boolean; ctrl: boolean; sentAt: number }
  | { version: 1; type: "wheel"; deltaX: number; deltaY: number; x: number; y: number; sentAt: number }
  | { version: 1; type: "touch"; phase: "start" | "move" | "end"; x: number; y: number; pointerId: number; sentAt: number }
  | { version: 1; type: "gamepad"; axes: number[]; buttons: number[]; sentAt: number }
  | { version: 1; type: "xr_pose"; position: [number, number, number]; orientation: [number, number, number, number]; sentAt: number };

export interface AdapterDescriptor {
  key: AdapterKey;
  displayName: string;
  capabilities: ExecutionCapabilities;
}

export interface AuditEvent {
  id?: string;
  organizationId: string;
  actorUserId: string;
  action: string;
  resourceId?: string;
  sessionId?: string;
  occurredAt: string;
  details?: Record<string, unknown>;
}

const RESOURCE_TYPES = new Set<ResourceType>([
  "game", "business_application", "browser_application", "remote_workspace",
  "conference", "workshop", "broadcast", "immersive_experience"
]);
const ADAPTERS = new Set<AdapterKey>([
  "browser-peer", "device-bridge", "cloud-runtime", "android-runtime",
  "console-bridge", "browser-session", "native-integration", "conference-media"
]);
const RIGHTS_BASES = new Set<RightsBasis>([
  "original_content", "public_domain", "publisher_license", "customer_license",
  "user_authorized_device", "api_authorization", "other_documented_permission"
]);

/** Runtime manifest validation used by admin APIs and provider adapters. */
export function validateResourceManifest(value: unknown): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["Manifest must be an object"];
  const item = value as Record<string, any>;
  if (item.schemaVersion !== "1.0") errors.push("schemaVersion must be 1.0");
  if (typeof item.resourceId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,119}$/.test(item.resourceId)) errors.push("resourceId must be 2-120 safe characters");
  if (typeof item.name !== "string" || item.name.trim().length < 2 || item.name.length > 160) errors.push("name must be 2-160 characters");
  if (typeof item.description !== "string" || item.description.length > 2000) errors.push("description must be a string up to 2000 characters");
  if (!RESOURCE_TYPES.has(item.resourceType)) errors.push("resourceType is unsupported");
  if (!Array.isArray(item.tags) || item.tags.some((tag: unknown) => typeof tag !== "string" || tag.length > 40)) errors.push("tags must be an array of short strings");
  if (!item.execution || typeof item.execution !== "object" || !ADAPTERS.has(item.execution.adapter)) errors.push("execution.adapter is unsupported");
  if (!item.execution || typeof item.execution.runtime !== "string" || !["browser", "windows", "linux", "macos", "android", "ios_device", "console", "physical_device", "provider_managed"].includes(item.execution.runtime)) errors.push("execution.runtime is unsupported");
  if (!item.execution || typeof item.execution.profile !== "string" || item.execution.profile.length > 120) errors.push("execution.profile is required");
  if (!item.delivery || !["interactive", "broadcast", "hybrid", "api"].includes(item.delivery.mode)) errors.push("delivery.mode is unsupported");
  if (!item.delivery || !Array.isArray(item.delivery.transports) || item.delivery.transports.some((transport: string) => !["webrtc", "sfu", "hls", "websocket", "https"].includes(transport))) errors.push("delivery.transports is invalid");
  if (!item.interaction || !Array.isArray(item.interaction.inputs)) errors.push("interaction.inputs must be an array");
  if (!item.interaction || !["disabled", "text_only", "full"].includes(item.interaction.clipboard)) errors.push("interaction.clipboard is invalid");
  if (!item.interaction || typeof item.interaction.fileTransfer !== "boolean") errors.push("interaction.fileTransfer must be boolean");
  if (!item.interaction || !["disabled", "consent_required", "allowed"].includes(item.interaction.recording)) errors.push("interaction.recording is invalid");
  if (!item.rights || !["approved", "pending_review", "restricted", "rejected"].includes(item.rights.status)) errors.push("rights.status is invalid");
  if (!item.rights || !RIGHTS_BASES.has(item.rights.basis)) errors.push("rights.basis is invalid");
  if (!["available", "planned", "disabled"].includes(item.availability)) errors.push("availability is invalid");
  if (item.availability === "available" && item.rights?.status !== "approved") errors.push("A resource cannot be available unless its rights status is approved");
  return errors;
}
