import { randomUUID } from "node:crypto";
import type { AuditEvent, ExperienceSession, SessionStatus, AdapterKey } from "@uxr/contracts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config.js";

export interface NewSession {
  organizationId: string;
  resourceId: string;
  adapter: AdapterKey;
  deliveryAdapterId: string;
  createdBy: string;
  expiresAt: string;
  metadata?: Record<string, unknown>;
}

export interface SessionRepository {
  create(input: NewSession): Promise<ExperienceSession>;
  get(sessionId: string): Promise<ExperienceSession | undefined>;
  update(sessionId: string, patch: Partial<Pick<ExperienceSession, "status" | "endedAt" | "metadata" | "providerSessionId">>): Promise<ExperienceSession | undefined>;
  recordAudit(event: AuditEvent): Promise<void>;
}

export class InMemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<string, ExperienceSession>();
  private readonly auditEvents: AuditEvent[] = [];
  async create(input: NewSession): Promise<ExperienceSession> {
    const session: ExperienceSession = { id: randomUUID(), ...input, status: "awaiting_host", createdAt: new Date().toISOString() };
    this.sessions.set(session.id, session);
    return session;
  }
  async get(sessionId: string): Promise<ExperienceSession | undefined> { return this.sessions.get(sessionId); }
  async update(sessionId: string, patch: Partial<Pick<ExperienceSession, "status" | "endedAt" | "metadata" | "providerSessionId">>): Promise<ExperienceSession | undefined> {
    const current = this.sessions.get(sessionId);
    if (!current) return undefined;
    const updated = { ...current, ...patch };
    this.sessions.set(sessionId, updated);
    return updated;
  }
  async recordAudit(event: AuditEvent): Promise<void> { this.auditEvents.push({ ...event, id: event.id ?? randomUUID() }); }
}

function fromRow(row: Record<string, unknown>): ExperienceSession {
  return {
    id: String(row.id), organizationId: String(row.organization_id), resourceId: String(row.resource_id),
    adapter: row.adapter_key as AdapterKey, deliveryAdapterId: String(row.delivery_adapter_id ?? "peer-webrtc"), status: row.status as SessionStatus,
    createdBy: String(row.created_by), createdAt: String(row.created_at), expiresAt: String(row.expires_at),
    ...(row.ended_at ? { endedAt: String(row.ended_at) } : {}),
    ...(row.provider_session_id ? { providerSessionId: String(row.provider_session_id) } : {}),
    metadata: (row.metadata as Record<string, unknown> | null) ?? undefined
  };
}

export class SupabaseSessionRepository implements SessionRepository {
  private readonly client: SupabaseClient;
  constructor() {
    this.client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  }
  async create(input: NewSession): Promise<ExperienceSession> {
    const { data, error } = await this.client.from("uxr_sessions").insert({
      organization_id: input.organizationId, resource_id: input.resourceId, adapter_key: input.adapter, delivery_adapter_id: input.deliveryAdapterId,
      status: "awaiting_host", created_by: input.createdBy, expires_at: input.expiresAt, metadata: input.metadata ?? {}
    }).select("*").single();
    if (error || !data) throw new Error(`SESSION_PERSISTENCE_FAILED:${error?.message ?? "no row returned"}`);
    return fromRow(data as Record<string, unknown>);
  }
  async get(sessionId: string): Promise<ExperienceSession | undefined> {
    const { data, error } = await this.client.from("uxr_sessions").select("*").eq("id", sessionId).maybeSingle();
    if (error) throw new Error(`SESSION_READ_FAILED:${error.message}`);
    return data ? fromRow(data as Record<string, unknown>) : undefined;
  }
  async update(sessionId: string, patch: Partial<Pick<ExperienceSession, "status" | "endedAt" | "metadata" | "providerSessionId">>): Promise<ExperienceSession | undefined> {
    const update: Record<string, unknown> = {};
    if (patch.status) update.status = patch.status;
    if (patch.endedAt !== undefined) update.ended_at = patch.endedAt;
    if (patch.metadata !== undefined) update.metadata = patch.metadata;
    if (patch.providerSessionId !== undefined) update.provider_session_id = patch.providerSessionId;
    const { data, error } = await this.client.from("uxr_sessions").update(update).eq("id", sessionId).select("*").maybeSingle();
    if (error) throw new Error(`SESSION_UPDATE_FAILED:${error.message}`);
    return data ? fromRow(data as Record<string, unknown>) : undefined;
  }
  async recordAudit(event: AuditEvent): Promise<void> {
    const { error } = await this.client.from("uxr_audit_events").insert({
      organization_id: event.organizationId, actor_user_id: event.actorUserId, action: event.action,
      resource_id: event.resourceId ?? null, session_id: event.sessionId ?? null,
      occurred_at: event.occurredAt, details: event.details ?? {}
    });
    if (error) throw new Error(`AUDIT_WRITE_FAILED:${error.message}`);
  }
}

export function createSessionRepository(): SessionRepository {
  return config.storageMode === "supabase" ? new SupabaseSessionRepository() : new InMemorySessionRepository();
}
