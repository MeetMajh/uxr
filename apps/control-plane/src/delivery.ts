import type { ResourceManifest, ExperienceSession } from "@uxr/contracts";
import { getIceServers } from "./config.js";

export interface DeliveryCapabilities {
  id: string;
  displayName: string;
  transports: string[];
  modes: string[];
  maxParticipants: number;
  status: "ready" | "not_configured";
}

export interface DeliveryProvision {
  adapterId: string;
  signalingPath?: string;
  iceServers?: RTCIceServer[];
  providerConfiguration?: Record<string, unknown>;
}

export interface MediaDeliveryAdapter {
  readonly id: string;
  capabilities(): DeliveryCapabilities;
  supports(resource: ResourceManifest): boolean;
  provision(session: ExperienceSession, resource: ResourceManifest): Promise<DeliveryProvision>;
  close(sessionId: string): Promise<void>;
}

class PeerWebRtcDelivery implements MediaDeliveryAdapter {
  readonly id = "peer-webrtc";
  capabilities(): DeliveryCapabilities {
    return { id: this.id, displayName: "Peer WebRTC", transports: ["webrtc"], modes: ["interactive"], maxParticipants: 1, status: "ready" };
  }
  supports(resource: ResourceManifest): boolean {
    return ["browser-peer", "device-bridge", "console-bridge"].includes(resource.execution.adapter) && resource.delivery.mode === "interactive" && resource.delivery.transports.includes("webrtc") && (resource.delivery.maxParticipants ?? 1) <= 1 && !resource.delivery.spectatorMode;
  }
  async provision(_session: ExperienceSession, _resource: ResourceManifest): Promise<DeliveryProvision> {
    return { adapterId: this.id, signalingPath: "/v1/signaling", iceServers: getIceServers() };
  }
  async close(_sessionId: string): Promise<void> {}
}

class PlannedDelivery implements MediaDeliveryAdapter {
  constructor(
    readonly id: string,
    private readonly displayName: string,
    private readonly modes: string[],
    private readonly transports: string[],
    private readonly maxParticipants: number,
    private readonly predicate: (resource: ResourceManifest) => boolean = () => true
  ) {}
  capabilities(): DeliveryCapabilities {
    return { id: this.id, displayName: this.displayName, transports: this.transports, modes: this.modes, maxParticipants: this.maxParticipants, status: "not_configured" };
  }
  supports(resource: ResourceManifest): boolean {
    return this.predicate(resource) && this.modes.includes(resource.delivery.mode) && resource.delivery.transports.some((transport) => this.transports.includes(transport));
  }
  async provision(_session: ExperienceSession, _resource: ResourceManifest): Promise<DeliveryProvision> {
    throw new Error(`DELIVERY_ADAPTER_NOT_CONFIGURED:${this.id}`);
  }
  async close(_sessionId: string): Promise<void> {}
}

export class DeliveryRegistry {
  private readonly items: MediaDeliveryAdapter[] = [];
  register(adapter: MediaDeliveryAdapter): void { this.items.push(adapter); }
  capabilities(): DeliveryCapabilities[] { return this.items.map((item) => item.capabilities()); }
  get(id: string): MediaDeliveryAdapter {
    const item = this.items.find((adapter) => adapter.id === id);
    if (!item) throw new Error(`UNKNOWN_DELIVERY_ADAPTER:${id}`);
    return item;
  }
  select(resource: ResourceManifest): MediaDeliveryAdapter {
    const candidates = this.items.filter((adapter) => adapter.supports(resource));
    const selected = candidates.find((adapter) => adapter.capabilities().status === "ready") ?? candidates[0];
    if (!selected) throw new Error(`NO_DELIVERY_ADAPTER:${resource.delivery.mode}:${resource.delivery.transports.join(",")}`);
    return selected;
  }
}

export const deliveryAdapters = new DeliveryRegistry();
deliveryAdapters.register(new PeerWebRtcDelivery());
deliveryAdapters.register(new PlannedDelivery("provider-stream-sdk", "Provider Stream SDK", ["interactive"], ["webrtc", "https"], 100, (resource) => resource.execution.adapter === "cloud-runtime"));
deliveryAdapters.register(new PlannedDelivery("sfu-webrtc", "WebRTC Selective Forwarding Unit", ["interactive", "hybrid"], ["sfu", "webrtc"], 1000, (resource) => resource.delivery.mode === "hybrid" || (resource.delivery.maxParticipants ?? 1) > 1 || resource.delivery.spectatorMode === true));
deliveryAdapters.register(new PlannedDelivery("cdn-hls", "HLS Broadcast CDN", ["broadcast", "hybrid"], ["hls"], 100000, (resource) => resource.delivery.mode === "broadcast" || resource.delivery.mode === "hybrid"));
