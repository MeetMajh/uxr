import type {
  AdapterDescriptor, AdapterKey, ExecutionCapabilities, ExecutionStartRequest,
  ExecutionStartResult, ResourceManifest, RuntimeKind
} from "@uxr/contracts";

export interface ExecutionAdapter {
  readonly key: AdapterKey;
  capabilities(): ExecutionCapabilities;
  start(request: ExecutionStartRequest): Promise<ExecutionStartResult>;
  stop(providerSessionId: string): Promise<void>;
}

export class BrowserPeerAdapter implements ExecutionAdapter {
  readonly key = "browser-peer" as const;
  capabilities(): ExecutionCapabilities {
    return { runtimes: ["browser"], interactive: true, broadcast: false, inputs: ["keyboard", "pointer", "touch", "gamepad"], maxParticipants: 1, status: "ready" };
  }
  async start(request: ExecutionStartRequest): Promise<ExecutionStartResult> {
    if (request.resource.execution.runtime !== "browser") throw new Error("BROWSER_RUNTIME_MISMATCH");
    return { providerSessionId: request.session.id, connectionMode: "browser-peer", hostRequired: true };
  }
  async stop(_providerSessionId: string): Promise<void> { /* browser host receives session-ended over signaling */ }
}


export class DeviceBridgeAdapter implements ExecutionAdapter {
  readonly key = "device-bridge" as const;
  capabilities(): ExecutionCapabilities {
    return {
      runtimes: ["windows", "macos"], interactive: true, broadcast: false,
      inputs: ["keyboard", "pointer", "touch", "gamepad"], maxParticipants: 1, status: "ready",
      notes: ["Requires a paired Windows or macOS Device Bridge host online in the resource owner's organization.", "Captures one user-selected application window; OS-wide desktop capture is not supported.", "Windows uses its scoped Win32 input helper; macOS uses CoreGraphics input and requires Accessibility permission. Both require the target application to remain foreground.", "Virtual gamepad support is provider- and OS-dependent. Windows has an optional separately licensed Virtual HID driver; macOS virtual gamepad emulation is not included in this release. Availability must be checked on the host."]
    };
  }
  async start(request: ExecutionStartRequest): Promise<ExecutionStartResult> {
    if (!["windows", "macos"].includes(request.resource.execution.runtime)) throw new Error("DEVICE_BRIDGE_REQUIRES_SUPPORTED_DESKTOP_RUNTIME");
    const deviceId = request.session.metadata?.deviceId;
    if (typeof deviceId !== "string" || !deviceId) throw new Error("DEVICE_BRIDGE_DEVICE_REQUIRED");
    return { providerSessionId: deviceId, connectionMode: "device-agent", hostRequired: false, clientConfiguration: { deviceId } };
  }
  async stop(_providerSessionId: string): Promise<void> { /* signalHub closes the host peer and its input channel */ }
}

class UnconfiguredAdapter implements ExecutionAdapter {
  constructor(
    readonly key: AdapterKey,
    private readonly runtimeKinds: RuntimeKind[],
    private readonly notes: string[]
  ) {}
  capabilities(): ExecutionCapabilities {
    return { runtimes: this.runtimeKinds, interactive: true, broadcast: false, inputs: [], maxParticipants: 1, status: "not_configured", notes: this.notes };
  }
  async start(_request: ExecutionStartRequest): Promise<ExecutionStartResult> {
    throw new Error(`ADAPTER_NOT_CONFIGURED:${this.key}`);
  }
  async stop(_providerSessionId: string): Promise<void> {}
}

class ApiIntegrationAdapter implements ExecutionAdapter {
  readonly key = "native-integration" as const;
  capabilities(): ExecutionCapabilities {
    return { runtimes: ["provider_managed"], interactive: false, broadcast: false, inputs: [], maxParticipants: 0, status: "not_configured", notes: ["API connectors use OAuth and provider APIs; they do not create a remote media session."] };
  }
  async start(_request: ExecutionStartRequest): Promise<ExecutionStartResult> {
    throw new Error("API_CONNECTOR_NOT_CONFIGURED: register a provider-specific OAuth connector");
  }
  async stop(_providerSessionId: string): Promise<void> {}
}

export class AdapterRegistry {
  private readonly adapters = new Map<AdapterKey, ExecutionAdapter>();
  register(adapter: ExecutionAdapter): void { this.adapters.set(adapter.key, adapter); }
  get(key: AdapterKey): ExecutionAdapter {
    const adapter = this.adapters.get(key);
    if (!adapter) throw new Error(`UNKNOWN_ADAPTER:${key}`);
    return adapter;
  }
  list(): AdapterDescriptor[] {
    return [...this.adapters.values()].map((adapter) => ({ key: adapter.key, displayName: adapter.key, capabilities: adapter.capabilities() }));
  }
}

export const adapters = new AdapterRegistry();
adapters.register(new BrowserPeerAdapter());
adapters.register(new DeviceBridgeAdapter());
adapters.register(new UnconfiguredAdapter("cloud-runtime", ["windows", "linux", "provider_managed"], ["Provider credentials, runtime provisioning, capacity management and provider SDK integration are required."]));
adapters.register(new UnconfiguredAdapter("android-runtime", ["android", "provider_managed"], ["Android image lifecycle, Play Services compatibility and device isolation are not implemented yet."]));
adapters.register(new UnconfiguredAdapter("console-bridge", ["console", "physical_device"], ["Requires an authorized console client or compliant physical capture bridge and game-by-game compatibility review."]));
adapters.register(new UnconfiguredAdapter("browser-session", ["browser"], ["Isolated browser runtime and browser-session lifecycle are not implemented yet."]));
adapters.register(new ApiIntegrationAdapter());
adapters.register(new UnconfiguredAdapter("conference-media", ["provider_managed"], ["Production SFU, recording, moderation and broadcast routing are not implemented yet."]));

export function canLaunchResource(resource: ResourceManifest): boolean {
  return resource.availability === "available" && resource.rights.status === "approved";
}
