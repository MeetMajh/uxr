import type { ResourceManifest } from "@uxr/contracts";

/**
 * Seed catalogue for the developer environment. Production deployments should back
 * this registry with an approved manifest store and a rights-review workflow.
 */
export const resourceCatalog: ResourceManifest[] = [
  {
    schemaVersion: "1.0", resourceId: "neon-runner", name: "Neon Runner",
    description: "Original browser-native arcade sample used to validate the interactive delivery loop.",
    resourceType: "game", tags: ["arcade", "demo", "touch", "gamepad"],
    owner: { publisher: "UXR Sample Content" },
    execution: { adapter: "browser-peer", runtime: "browser", profile: "browser-60fps" },
    delivery: { mode: "interactive", transports: ["webrtc"], targetFrameRate: 60, maxParticipants: 1, spectatorMode: false },
    interaction: { inputs: ["keyboard", "pointer", "touch", "gamepad"], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "approved", basis: "original_content", evidenceReference: "UXR-original-sample-content-v1" },
    availability: "available", metadata: { demoOnly: true }
  },
  {
    schemaVersion: "1.0", resourceId: "quickbooks-online-connector", name: "QuickBooks Online integration",
    description: "Reference integration profile. Uses Intuit OAuth and authorized APIs; it is not a streamed QuickBooks instance.",
    resourceType: "business_application", tags: ["accounting", "finance", "oauth", "api"],
    execution: { adapter: "native-integration", runtime: "provider_managed", profile: "oauth-api-connector" },
    delivery: { mode: "api", transports: ["https"] },
    interaction: { inputs: [], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "pending_review", basis: "api_authorization" }, availability: "planned"
  },
  {
    schemaVersion: "1.0", resourceId: "windows-business-workspace", name: "Windows business application workspace",
    description: "Remote Windows application profile for licensed customer software such as desktop accounting, CRM or ERP products.",
    resourceType: "remote_workspace", tags: ["windows", "accounting", "crm", "erp", "enterprise"],
    execution: { adapter: "cloud-runtime", runtime: "windows", profile: "standard-desktop" },
    delivery: { mode: "interactive", transports: ["webrtc"], targetFrameRate: 30, maxParticipants: 1 },
    interaction: { inputs: ["keyboard", "pointer", "touch"], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "pending_review", basis: "customer_license" }, availability: "planned"
  },
  {
    schemaVersion: "1.0", resourceId: "android-virtual-device", name: "Android application runtime",
    description: "Virtual Android execution profile for compatible applications, subject to image, Play Services, DRM and publisher requirements.",
    resourceType: "browser_application", tags: ["android", "mobile", "cloud-device"],
    execution: { adapter: "android-runtime", runtime: "android", profile: "android-standard" },
    delivery: { mode: "interactive", transports: ["webrtc"], targetFrameRate: 30, maxParticipants: 1 },
    interaction: { inputs: ["touch", "keyboard", "gamepad"], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "pending_review", basis: "customer_license" }, availability: "planned"
  },
  {
    schemaVersion: "1.0", resourceId: "user-pc-application", name: "User-owned PC application",
    description: "Personal Windows Device Bridge profile. Applications execute on a paired user-controlled PC after its owner selects and consents to capture of a specific application window.",
    resourceType: "remote_workspace", tags: ["bring-your-own-device", "windows", "selected-window"],
    execution: { adapter: "device-bridge", runtime: "windows", profile: "paired-window-capture" },
    delivery: { mode: "interactive", transports: ["webrtc"], targetFrameRate: 60, maxParticipants: 1 },
    interaction: { inputs: ["keyboard", "pointer", "touch", "gamepad"], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "approved", basis: "user_authorized_device", evidenceReference: "Per-session device-owner pairing and selected-window consent; game/software licensing remains the user's responsibility." }, availability: "available"
  },
  {
    schemaVersion: "1.0", resourceId: "user-mac-application", name: "User-owned Mac application",
    description: "Personal macOS Device Bridge profile. Applications execute on a paired user-controlled Mac after its owner confirms the application launch, selects a window and grants macOS capture/input permissions.",
    resourceType: "remote_workspace", tags: ["bring-your-own-device", "macos", "selected-window"],
    execution: { adapter: "device-bridge", runtime: "macos", profile: "paired-window-capture" },
    delivery: { mode: "interactive", transports: ["webrtc"], targetFrameRate: 60, maxParticipants: 1 },
    interaction: { inputs: ["keyboard", "pointer", "touch", "gamepad"], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "approved", basis: "user_authorized_device", evidenceReference: "Per-session device-owner pairing, app launch confirmation and selected-window consent; game/software licensing remains the user's responsibility." }, availability: "available"
  },
  {
    schemaVersion: "1.0", resourceId: "console-remote-play", name: "Authorized console connection",
    description: "Console bridge profile for approved Remote Play or physical capture workflows. Console platform and game permissions remain mandatory.",
    resourceType: "game", tags: ["console", "remote-play", "controller"],
    execution: { adapter: "console-bridge", runtime: "console", profile: "authorized-console-bridge" },
    delivery: { mode: "interactive", transports: ["webrtc"], targetFrameRate: 60, maxParticipants: 1 },
    interaction: { inputs: ["gamepad"], clipboard: "disabled", fileTransfer: false, recording: "disabled" },
    rights: { status: "pending_review", basis: "user_authorized_device" }, availability: "planned"
  },
  {
    schemaVersion: "1.0", resourceId: "conference-room", name: "Interactive conference room",
    description: "Multi-participant live room profile with presenter, attendee and spectator roles. Requires a production SFU/media adapter.",
    resourceType: "conference", tags: ["conference", "webinar", "breakout", "live"],
    execution: { adapter: "conference-media", runtime: "provider_managed", profile: "interactive-room" },
    delivery: { mode: "hybrid", transports: ["webrtc", "sfu", "hls"], maxParticipants: 500, spectatorMode: true },
    interaction: { inputs: ["microphone", "camera", "pointer"], clipboard: "disabled", fileTransfer: false, recording: "consent_required" },
    rights: { status: "approved", basis: "original_content", evidenceReference: "UXR-room-template-v1" }, availability: "planned"
  }
];

export function findResource(resourceId: string): ResourceManifest | undefined {
  return resourceCatalog.find((resource) => resource.resourceId === resourceId);
}

export function findResourceForOrganization(resourceId: string, organizationId: string): ResourceManifest | undefined {
  const resource = findResource(resourceId);
  if (!resource) return undefined;
  if (resource.owner?.organizationId && resource.owner.organizationId !== organizationId) return undefined;
  return resource;
}

export function listResourcesForOrganization(organizationId: string): ResourceManifest[] {
  return resourceCatalog.filter((resource) => !resource.owner?.organizationId || resource.owner.organizationId === organizationId);
}

export function registerResourceForOrganization(resource: ResourceManifest, organizationId: string): ResourceManifest {
  if (findResource(resource.resourceId)) throw new Error("RESOURCE_ID_ALREADY_EXISTS");
  const owned: ResourceManifest = { ...resource, owner: { ...resource.owner, organizationId } };
  resourceCatalog.push(owned);
  return owned;
}
