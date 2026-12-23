import type { ResourceManifest } from "@uxr/contracts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config.js";
import { resourceCatalog } from "./resources.js";

export interface ResourceRepository {
  list(organizationId: string): Promise<ResourceManifest[]>;
  get(organizationId: string, resourceId: string): Promise<ResourceManifest | undefined>;
  register(organizationId: string, manifest: ResourceManifest): Promise<ResourceManifest>;
}

export class InMemoryResourceRepository implements ResourceRepository {
  private readonly items = new Map<string, ResourceManifest>();
  constructor() { for (const resource of resourceCatalog) this.items.set(this.key("", resource.resourceId), resource); }
  private key(organizationId: string, resourceId: string): string { return `${organizationId}:${resourceId}`; }
  async list(organizationId: string): Promise<ResourceManifest[]> {
    return [...this.items.values()].filter((item) => !item.owner?.organizationId || item.owner.organizationId === organizationId);
  }
  async get(organizationId: string, resourceId: string): Promise<ResourceManifest | undefined> {
    const local = this.items.get(this.key(organizationId, resourceId));
    const global = this.items.get(this.key("", resourceId));
    return local ?? global;
  }
  async register(organizationId: string, manifest: ResourceManifest): Promise<ResourceManifest> {
    const key = this.key(organizationId, manifest.resourceId);
    if (this.items.has(key) || this.items.has(this.key("", manifest.resourceId))) throw new Error("RESOURCE_ID_ALREADY_EXISTS");
    const owned = { ...manifest, owner: { ...manifest.owner, organizationId } };
    this.items.set(key, owned);
    return owned;
  }
}

export class SupabaseResourceRepository implements ResourceRepository {
  private readonly client: SupabaseClient;
  constructor() {
    this.client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  }
  async list(organizationId: string): Promise<ResourceManifest[]> {
    const { data, error } = await this.client.from("uxr_resource_manifests").select("manifest,resource_id").eq("organization_id", organizationId);
    if (error) throw new Error(`RESOURCE_LIST_FAILED:${error.message}`);
    const custom = (data ?? []).map((row: { manifest: unknown }) => row.manifest as ResourceManifest);
    const global = resourceCatalog.filter((resource) => !resource.owner?.organizationId);
    const byId = new Map<string, ResourceManifest>();
    for (const item of [...global, ...custom]) byId.set(item.resourceId, item);
    return [...byId.values()];
  }
  async get(organizationId: string, resourceId: string): Promise<ResourceManifest | undefined> {
    const seed = resourceCatalog.find((resource) => resource.resourceId === resourceId && !resource.owner?.organizationId);
    const { data, error } = await this.client.from("uxr_resource_manifests").select("manifest").eq("organization_id", organizationId).eq("resource_id", resourceId).maybeSingle();
    if (error) throw new Error(`RESOURCE_READ_FAILED:${error.message}`);
    return data ? data.manifest as ResourceManifest : seed;
  }
  async register(organizationId: string, manifest: ResourceManifest): Promise<ResourceManifest> {
    const existing = await this.get(organizationId, manifest.resourceId);
    if (existing) throw new Error("RESOURCE_ID_ALREADY_EXISTS");
    const owned = { ...manifest, owner: { ...manifest.owner, organizationId } };
    const { error } = await this.client.from("uxr_resource_manifests").insert({
      organization_id: organizationId, resource_id: manifest.resourceId, manifest: owned,
      rights_status: manifest.rights.status, availability: manifest.availability
    });
    if (error) throw new Error(`RESOURCE_REGISTER_FAILED:${error.message}`);
    return owned;
  }
}

export function createResourceRepository(): ResourceRepository {
  return config.storageMode === "supabase" ? new SupabaseResourceRepository() : new InMemoryResourceRepository();
}
