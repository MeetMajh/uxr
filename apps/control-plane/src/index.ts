import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import rateLimit from "@fastify/rate-limit";
import { validateResourceManifest, type ResourceManifest, type CreateSessionRequest, type CreateSessionResponse, type ExperienceSession, type Principal } from "@uxr/contracts";
import { config, getIceServers } from "./config.js";
import { AuthService } from "./auth.js";
import { createResourceRepository } from "./resource-repository.js";
import { adapters, canLaunchResource } from "./adapters.js";
import { deliveryAdapters } from "./delivery.js";
import { createSessionRepository } from "./repository.js";
import { issueTicket, verifyTicket } from "./tickets.js";
import { SignalHub } from "./signal-hub.js";
import { DeviceBridgeRegistry, validateDeviceResource, type DeviceBridgeStore } from "./device-bridge.js";
import { SupabaseDeviceBridgeRegistry } from "./device-bridge-supabase.js";
import { randomUUID } from "node:crypto";

const app = Fastify({ logger: true, bodyLimit: 32 * 1024, trustProxy: false });
const auth = new AuthService();
const sessions = createSessionRepository();
const resources = createResourceRepository();
const deviceBridge: DeviceBridgeStore = config.storageMode === "supabase" ? new SupabaseDeviceBridgeRegistry() : new DeviceBridgeRegistry();
const signalHub = new SignalHub(sessions, async (sessionId) => { await deviceBridge.cancelSession(sessionId); }, 120_000);
await app.register(cors, { origin: config.webOrigins, credentials: true });
await app.register(websocket, { options: { maxPayload: 16 * 1024 } });
await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });

function organizationHeader(request: FastifyRequest): string | undefined {
  const value = request.headers["x-organization-id"];
  return typeof value === "string" ? value : undefined;
}
async function principalFor(request: FastifyRequest): Promise<Principal> {
  return auth.authenticate(request, organizationHeader(request));
}
function live(session: ExperienceSession): boolean {
  return !["ended", "failed", "stopping"].includes(session.status) && Date.parse(session.expiresAt) > Date.now();
}
function audit(principal: Principal, action: string, organizationId: string, details: Record<string, unknown> = {}, resourceId?: string, sessionId?: string) {
  return sessions.recordAudit({ organizationId, actorUserId: principal.userId, action, resourceId, sessionId, occurredAt: new Date().toISOString(), details });
}
function responseError(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected control-plane error";
}

app.get("/healthz", async () => ({ ok: true, service: "universal-experience-runtime-control-plane", version: "0.2.0", authMode: config.authMode, storageMode: config.storageMode, time: new Date().toISOString() }));
app.get("/v1/capabilities", async () => ({ adapters: adapters.list(), deliveryAdapters: deliveryAdapters.capabilities(), features: { resourceManifests: true, interactiveSessions: true, browserPeerDemo: true, multiPartySfu: false, broadcastDelivery: false, deviceBridge: true, cloudRuntime: false, androidRuntime: false, consoleBridge: false, nativeApiConnectors: false } }));

// Windows Device Bridge enrollment and command channel. Device credentials are
// opaque random secrets; only SHA-256 hashes are held by the configured registry.
app.post<{ Body: { deviceName?: string } }>("/v1/device-bridge/pairing-codes", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    if (!organizationId || !principal.organizationIds.includes(organizationId)) return reply.code(403).send({ error: "Organization membership is required" });
    const issued = await deviceBridge.createPairingCode(principal, organizationId);
    return reply.code(201).send(issued);
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Body: { pairingCode?: string; deviceName?: string; devicePlatform?: string } }>("/v1/device-bridge/pair", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
  try {
    const { pairingCode, deviceName } = request.body ?? {};
    const devicePlatform = request.body?.devicePlatform ?? "windows";
    if (typeof pairingCode !== "string" || typeof deviceName !== "string" || !["windows", "macos"].includes(devicePlatform)) return reply.code(400).send({ error: "pairingCode, deviceName and a supported devicePlatform (windows or macos) are required" });
    const result = await deviceBridge.pair(pairingCode, deviceName, devicePlatform as "windows" | "macos");
    return reply.code(201).send(result);
  } catch (error) { return reply.code(400).send({ error: responseError(error) }); }
});

app.get("/v1/device-bridge/devices", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    if (!organizationId || !principal.organizationIds.includes(organizationId)) return reply.code(403).send({ error: "Organization membership is required" });
    return { devices: await deviceBridge.list(organizationId, principal) };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Body: { applications?: unknown[] } }>("/v1/device-bridge/inventory", { config: { rateLimit: { max: 8, timeWindow: "1 minute" } } }, async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    const applications = request.body?.applications;
    if (!Array.isArray(applications)) return reply.code(400).send({ error: "applications must be an array" });
    const result = await deviceBridge.reportInventory(typeof token === "string" ? token : undefined, applications as never[]);
    return { ok: true, ...result, reportedAt: new Date().toISOString() };
  } catch (error) { return reply.code(400).send({ error: responseError(error) }); }
});

app.get("/v1/device-bridge/applications/authorized", async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    return { applications: await deviceBridge.approvedApplications(typeof token === "string" ? token : undefined) };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.get<{ Params: { deviceId: string } }>("/v1/device-bridge/devices/:deviceId/applications", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    if (!organizationId || !principal.organizationIds.includes(organizationId)) return reply.code(403).send({ error: "Organization membership is required" });
    return { applications: await deviceBridge.listApplications(organizationId, request.params.deviceId, principal) };
  } catch (error) { return reply.code(403).send({ error: responseError(error) }); }
});

app.put<{ Params: { deviceId: string; applicationId: string }; Body: { authorization?: string } }>("/v1/device-bridge/devices/:deviceId/applications/:applicationId/authorization", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    if (!organizationId || !principal.organizationIds.includes(organizationId)) return reply.code(403).send({ error: "Organization membership is required" });
    if (!auth.canManageOrganization(principal)) return reply.code(403).send({ error: "Organization administrator permission required to approve applications" });
    const authorization = request.body?.authorization;
    if (authorization !== "approved" && authorization !== "blocked") return reply.code(400).send({ error: "authorization must be approved or blocked" });
    const application = await deviceBridge.authorizeApplication(organizationId, request.params.deviceId, request.params.applicationId, authorization, principal);
    await audit(principal, "device.application.authorization_changed", organizationId, { deviceId: request.params.deviceId, applicationId: request.params.applicationId, authorization });
    return { application };
  } catch (error) { return reply.code(403).send({ error: responseError(error) }); }
});

app.post("/v1/device-bridge/commands/next", { config: { rateLimit: { max: 3000, timeWindow: "1 minute" } } }, async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    const result = await deviceBridge.nextCommand(typeof token === "string" ? token : undefined);
    if (result.expiredSessionId) {
      const expired = await sessions.get(result.expiredSessionId);
      if (expired && !["ended", "failed"].includes(expired.status)) {
        await sessions.update(expired.id, { status: "failed", endedAt: new Date().toISOString() });
        await deliveryAdapters.get(expired.deliveryAdapterId).close(expired.id).catch(() => undefined);
        await signalHub.endSession(expired.id);
      }
    }
    return { command: result.command ?? null, deviceId: result.deviceId, serverTime: new Date().toISOString() };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Params: { commandId: string } }>("/v1/device-bridge/commands/:commandId/ack", async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    await deviceBridge.acknowledge(typeof token === "string" ? token : undefined, request.params.commandId);
    return { ok: true };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Params: { sessionId: string } }>("/v1/device-bridge/sessions/:sessionId/stop", async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    const device = await deviceBridge.authenticateDevice(typeof token === "string" ? token : undefined);
    const session = await sessions.get(request.params.sessionId);
    if (!session || session.adapter !== "device-bridge" || session.metadata?.deviceId !== device.deviceId) {
      return reply.code(404).send({ error: "Device session not found" });
    }
    if (session.status === "ended") return { ok: true, session };
    await sessions.update(session.id, { status: "stopping" });
    await adapters.get(session.adapter).stop(session.providerSessionId ?? session.id).catch(() => undefined);
    await deviceBridge.cancelSession(session.id);
    await deliveryAdapters.get(session.deliveryAdapterId).close(session.id).catch(() => undefined);
    await signalHub.endSession(session.id);
    const ended = await sessions.update(session.id, { status: "ended", endedAt: new Date().toISOString() });
    await sessions.recordAudit({
      organizationId: session.organizationId, actorUserId: session.createdBy,
      action: "device.session.stopped", resourceId: session.resourceId, sessionId: session.id,
      occurredAt: new Date().toISOString(), details: { deviceId: device.deviceId, initiatedBy: "paired-device" }
    });
    return { ok: true, session: ended };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Params: { sessionId: string } }>("/v1/device-bridge/sessions/:sessionId/recover", async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    const owner = await deviceBridge.ownsActiveSession(typeof token === "string" ? token : undefined, request.params.sessionId);
    const session = await sessions.get(request.params.sessionId);
    if (!session || session.adapter !== "device-bridge" || session.metadata?.deviceId !== owner.deviceId ||
        session.organizationId !== owner.organizationId || session.createdBy !== owner.userId || !live(session)) {
      return reply.code(404).send({ error: "Recoverable device session not found" });
    }
    const ttl = Math.min(config.ticketTtlSeconds, Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000));
    if (ttl <= 0) return reply.code(410).send({ error: "Session expired" });
    const hostTicket = issueTicket({ sub: session.createdBy, organizationId: session.organizationId, sessionId: session.id, role: "host", deviceId: owner.deviceId }, ttl);
    return {
      sessionId: session.id,
      hostTicket,
      apiOrigin: config.apiPublicOrigin,
      signalingPath: "/v1/signaling",
      iceServers: getIceServers(),
      sessionExpiresAt: session.expiresAt,
      resource: { resourceId: session.resourceId, name: String(session.metadata?.resourceName ?? session.resourceId) },
      ...(typeof session.metadata?.launchApplicationId === "string" ? { launchApplicationId: session.metadata.launchApplicationId } : {})
    };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post("/v1/device-bridge/unpair", async (request, reply) => {
  try {
    const token = request.headers["x-uxr-device-token"];
    const result = await deviceBridge.revokeSelf(typeof token === "string" ? token : undefined);
    for (const sessionId of result.sessionIds) {
      const session = await sessions.get(sessionId);
      if (!session || ["ended", "failed"].includes(session.status)) continue;
      await sessions.update(sessionId, { status: "stopping" });
      await adapters.get(session.adapter).stop(session.providerSessionId ?? session.id).catch(() => undefined);
      await deliveryAdapters.get(session.deliveryAdapterId).close(session.id).catch(() => undefined);
      await signalHub.endSession(session.id);
      await sessions.update(sessionId, { status: "ended", endedAt: new Date().toISOString() });
    }
    return { ok: true, deviceId: result.deviceId, status: "revoked", terminatedSessions: result.sessionIds.length };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Params: { deviceId: string } }>("/v1/device-bridge/devices/:deviceId/revoke", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    if (!organizationId || !principal.organizationIds.includes(organizationId)) return reply.code(403).send({ error: "Organization membership is required" });
    const activeSessionIds = await deviceBridge.revoke(organizationId, request.params.deviceId, principal);
    for (const sessionId of activeSessionIds) {
      const session = await sessions.get(sessionId);
      if (!session || ["ended", "failed"].includes(session.status)) continue;
      await sessions.update(sessionId, { status: "stopping" });
      await adapters.get(session.adapter).stop(session.providerSessionId ?? session.id).catch(() => undefined);
      await deliveryAdapters.get(session.deliveryAdapterId).close(session.id).catch(() => undefined);
      await signalHub.endSession(session.id);
      await sessions.update(sessionId, { status: "ended", endedAt: new Date().toISOString() });
    }
    await audit(principal, "device.revoked", organizationId, { deviceId: request.params.deviceId, terminatedSessions: activeSessionIds.length });
    return { ok: true, deviceId: request.params.deviceId, status: "revoked", terminatedSessions: activeSessionIds.length };
  } catch (error) { return reply.code(403).send({ error: responseError(error) }); }
});

app.get("/v1/resources", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    return { resources: await resources.list(organizationId), organizationId };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});
app.get<{ Params: { resourceId: string } }>("/v1/resources/:resourceId", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    const resource = await resources.get(organizationId, request.params.resourceId);
    return resource ? { resource } : reply.code(404).send({ error: "Resource not found" });
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.post<{ Body: ResourceManifest }>("/v1/resources", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const organizationId = organizationHeader(request) ?? principal.organizationIds[0];
    if (!auth.canManageOrganization(principal)) return reply.code(403).send({ error: "Organization administrator permission required" });
    const errors = validateResourceManifest(request.body);
    if (errors.length) return reply.code(400).send({ error: "Invalid resource manifest", details: errors });
    if (request.body.owner?.organizationId && request.body.owner.organizationId !== organizationId && !principal.roles.includes("platform_admin")) {
      return reply.code(403).send({ error: "Organizations may only register resources they own" });
    }
    if (request.body.rights.status === "approved" && !request.body.rights.evidenceReference) {
      return reply.code(400).send({ error: "Approved rights require an evidenceReference" });
    }
    const resource = await resources.register(organizationId, request.body);
    await audit(principal, "resource.registered", organizationId, { resourceType: resource.resourceType, adapter: resource.execution.adapter }, resource.resourceId);
    return reply.code(201).send({ resource, persistence: config.storageMode });
  } catch (error) {
    const message = responseError(error);
    const status = /token|required|OIDC|organization|membership/i.test(message) ? 401 : /permission|administrator/i.test(message) ? 403 : 400;
    return reply.code(status).send({ error: message });
  }
});

app.post<{ Body: CreateSessionRequest }>("/v1/sessions", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
  let principal: Principal | undefined;
  let organizationId = "";
  let reservationDeviceId: string | undefined;
  let deviceReservationId: string | undefined;
  try {
    principal = await principalFor(request);
    organizationId = organizationHeader(request) ?? principal.organizationIds[0] ?? "";
    if (!organizationId || !principal.organizationIds.includes(organizationId)) return reply.code(403).send({ error: "Organization membership is required" });
    const resourceId = request.body?.resourceId;
    if (typeof resourceId !== "string" || resourceId.length > 120) return reply.code(400).send({ error: "resourceId is required" });
    const resource = await resources.get(organizationId, resourceId);
    if (!resource) return reply.code(404).send({ error: "Resource not found" });
    if (!canLaunchResource(resource)) return reply.code(409).send({
      error: "Resource is not launchable. Its execution adapter, rights review or availability gate is incomplete.",
      code: "RESOURCE_NOT_READY", availability: resource.availability, rightsStatus: resource.rights.status, adapter: resource.execution.adapter
    });
    if (!["interactive", "hybrid"].includes(resource.delivery.mode)) return reply.code(409).send({ error: "This resource requires a non-interactive delivery adapter", code: "DELIVERY_MODE_NOT_SUPPORTED" });
    const adapter = adapters.get(resource.execution.adapter);
    if (adapter.capabilities().status !== "ready") return reply.code(409).send({ error: `Execution adapter ${resource.execution.adapter} is not configured`, code: "ADAPTER_NOT_CONFIGURED" });
    let selectedDeviceId: string | undefined;
    if (resource.execution.adapter === "device-bridge") {
      validateDeviceResource(resource);
      if (typeof request.body.deviceId !== "string") return reply.code(400).send({ error: "deviceId is required for Device Bridge sessions", code: "DEVICE_ID_REQUIRED" });
      const configuredApplicationId = resource.execution.launchConfiguration?.applicationId;
      const requestedApplicationId = request.body.applicationId ?? configuredApplicationId;
      if (request.body.applicationId !== undefined && (typeof request.body.applicationId !== "string" || !/^(winapp|macapp)_[a-f0-9]{24}$/.test(request.body.applicationId))) {
        return reply.code(400).send({ error: "applicationId is invalid" });
      }
      if (configuredApplicationId !== undefined && (typeof configuredApplicationId !== "string" || !/^(winapp|macapp)_[a-f0-9]{24}$/.test(configuredApplicationId))) {
        return reply.code(400).send({ error: "The resource contains an invalid device application reference" });
      }
      if (typeof requestedApplicationId === "string" && !await deviceBridge.isApplicationApproved(request.body.deviceId, requestedApplicationId)) {
        return reply.code(403).send({ error: "This application has not been approved for the selected device", code: "DEVICE_APPLICATION_NOT_APPROVED" });
      }
      const targetDevice = await deviceBridge.getRunnableDevice(organizationId, request.body.deviceId, principal);
      if (targetDevice.platform !== resource.execution.runtime) {
        return reply.code(409).send({ error: `This resource requires a ${resource.execution.runtime} host, but the selected device is ${targetDevice.platform}.`, code: "DEVICE_PLATFORM_MISMATCH" });
      }
      deviceReservationId = await deviceBridge.reserveRunnableDevice(organizationId, request.body.deviceId, principal);
      reservationDeviceId = request.body.deviceId;
      selectedDeviceId = request.body.deviceId;
    }
    const mediaAdapter = deliveryAdapters.select(resource);
    if (mediaAdapter.capabilities().status !== "ready") return reply.code(409).send({ error: `Media delivery adapter ${mediaAdapter.id} is not configured`, code: "DELIVERY_ADAPTER_NOT_CONFIGURED" });
    const expiresAt = new Date(Date.now() + config.sessionTtlMinutes * 60_000).toISOString();
    const session = await sessions.create({ organizationId, resourceId, adapter: resource.execution.adapter, deliveryAdapterId: mediaAdapter.id, createdBy: principal.userId, expiresAt, metadata: { ...(request.body.metadata ?? {}), resourceName: resource.name, ...(selectedDeviceId ? { deviceId: selectedDeviceId } : {}), ...(typeof (request.body.applicationId ?? resource.execution.launchConfiguration?.applicationId) === "string" ? { launchApplicationId: String(request.body.applicationId ?? resource.execution.launchConfiguration?.applicationId) } : {}) } });
    let deliveryProvision: Awaited<ReturnType<typeof mediaAdapter.provision>> | undefined;
    let executionResult: Awaited<ReturnType<typeof adapter.start>> | undefined;
    try {
      executionResult = await adapter.start({ session, resource, principal });
      deliveryProvision = await mediaAdapter.provision(session, resource);
      await sessions.update(session.id, { providerSessionId: executionResult.providerSessionId });
    } catch (error) {
      if (executionResult) await adapter.stop(executionResult.providerSessionId).catch(() => undefined);
      await sessions.update(session.id, { status: "failed", endedAt: new Date().toISOString() });
      throw error;
    }
    if (!deliveryProvision || !executionResult) throw new Error("SESSION_PROVISIONING_INCOMPLETE");
    const ttl = Math.min(config.ticketTtlSeconds, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
    const hostTicket = issueTicket({ sub: principal.userId, organizationId, sessionId: session.id, role: "host", ...(selectedDeviceId ? { deviceId: selectedDeviceId } : {}) }, ttl);
    const playerTicket = issueTicket({ sub: principal.userId, organizationId, sessionId: session.id, role: "player" }, ttl);
    if (selectedDeviceId) {
      const commandId = randomUUID();
      try {
        await deviceBridge.enqueue(selectedDeviceId, {
          commandId, type: "start-session", deviceId: selectedDeviceId, sessionId: session.id,
          hostTicket, apiOrigin: config.apiPublicOrigin, signalingPath: deliveryProvision.signalingPath ?? "/v1/signaling",
          iceServers: deliveryProvision.iceServers ?? getIceServers(),
          resource: { resourceId: resource.resourceId, name: resource.name, capture: "selected-window" },
          ...(typeof (request.body.applicationId ?? resource.execution.launchConfiguration?.applicationId) === "string" ? { launchApplicationId: String(request.body.applicationId ?? resource.execution.launchConfiguration?.applicationId) } : {}),
          expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), sessionExpiresAt: expiresAt
        }, deviceReservationId);
        deviceReservationId = undefined;
      } catch (error) {
        await adapters.get(session.adapter).stop(executionResult.providerSessionId).catch(() => undefined);
        await mediaAdapter.close(session.id).catch(() => undefined);
        await deviceBridge.cancelSession(session.id);
        await sessions.update(session.id, { status: "failed", endedAt: new Date().toISOString() });
        throw error;
      }
    }
    let hostLaunchUrl: string | undefined;
    if (executionResult.hostRequired) {
      const hostUrl = new URL("/host.html", config.webOrigins[0]);
      // Fragment keeps the short-lived host ticket out of HTTP request logs and Referer headers.
      hostUrl.hash = new URLSearchParams({ ticket: hostTicket, api: config.apiPublicOrigin }).toString();
      hostLaunchUrl = hostUrl.toString();
    }
    const body: CreateSessionResponse = {
      session, ...(selectedDeviceId ? {} : { hostTicket }), playerTicket, signalingPath: deliveryProvision.signalingPath ?? "/v1/signaling", hostLaunchUrl,
      connectionMode: executionResult.connectionMode, providerConfiguration: executionResult.clientConfiguration,
      iceServers: deliveryProvision.iceServers ?? getIceServers(), deliveryAdapterId: mediaAdapter.id, delivery: resource.delivery, interaction: resource.interaction
    };
    try {
      await audit(principal, "session.created", organizationId, { adapter: resource.execution.adapter }, resourceId, session.id);
    } catch (auditError) {
      // Do not leave a runnable host command behind if the session audit record
      // cannot be committed. Roll back the provisioned execution and media lease.
      if (selectedDeviceId) await deviceBridge.cancelSession(session.id);
      await adapters.get(session.adapter).stop(executionResult.providerSessionId).catch(() => undefined);
      await mediaAdapter.close(session.id).catch(() => undefined);
      await signalHub.endSession(session.id);
      await sessions.update(session.id, { status: "failed", endedAt: new Date().toISOString() });
      throw auditError;
    }
    return reply.code(201).send(body);
  } catch (error) {
    if (reservationDeviceId && deviceReservationId) await deviceBridge.releaseReservation(reservationDeviceId, deviceReservationId);
    request.log.error(error);
    const message = responseError(error);
    const code = message.includes("DEVICE_OFFLINE") || message.includes("DEVICE_BUSY") || message.includes("DEVICE_NOT_FOUND") || message.includes("DEVICE_NOT_AVAILABLE") || message.includes("DEVICE_ACCESS_FORBIDDEN") || message.includes("DEVICE_RESERVATION") || message.includes("DEVICE_BRIDGE_") ? 409 : message.startsWith("ADAPTER_NOT_CONFIGURED") || message.includes("not configured") || message.includes("API_CONNECTOR_NOT_CONFIGURED") ? 409 : /token|required|authorized|organization|membership|OIDC/i.test(message) ? 401 : 500;
    return reply.code(code).send({ error: message });
  }
});

app.post<{ Params: { id: string } }>("/v1/sessions/:id/player-ticket", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const session = await sessions.get(request.params.id);
    if (!session || session.createdBy !== principal.userId || !principal.organizationIds.includes(session.organizationId) || !live(session)) {
      return reply.code(404).send({ error: "Active session not found or not authorized" });
    }
    const ttl = Math.min(config.ticketTtlSeconds, Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000));
    if (ttl <= 0) return reply.code(410).send({ error: "Session expired" });
    return { playerTicket: issueTicket({ sub: principal.userId, organizationId: session.organizationId, sessionId: session.id, role: "player" }, ttl), expiresIn: ttl };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.get<{ Params: { id: string } }>("/v1/sessions/:id", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const session = await sessions.get(request.params.id);
    if (!session || !principal.organizationIds.includes(session.organizationId)) return reply.code(404).send({ error: "Session not found" });
    return { session, live: live(session) };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});
app.post<{ Params: { id: string } }>("/v1/sessions/:id/stop", async (request, reply) => {
  try {
    const principal = await principalFor(request);
    const session = await sessions.get(request.params.id);
    if (!session || !principal.organizationIds.includes(session.organizationId)) return reply.code(404).send({ error: "Session not found" });
    if (session.createdBy !== principal.userId && !auth.canManageSession(principal)) return reply.code(403).send({ error: "Only the session owner or an authorized administrator can stop this session" });
    if (session.status === "ended") return { session };
    await sessions.update(session.id, { status: "stopping" });
    await adapters.get(session.adapter).stop(session.providerSessionId ?? session.id).catch(() => undefined);
    if (session.adapter === "device-bridge") await deviceBridge.cancelSession(session.id);
    await deliveryAdapters.get(session.deliveryAdapterId).close(session.id);
    await signalHub.endSession(session.id);
    const ended = await sessions.update(session.id, { status: "ended", endedAt: new Date().toISOString() });
    await audit(principal, "session.ended", session.organizationId, {}, session.resourceId, session.id);
    return { ok: true, session: ended };
  } catch (error) {
    const message = responseError(error);
    return reply.code(/token|required|OIDC/i.test(message) ? 401 : 500).send({ error: message });
  }
});

app.get("/v1/stream-config", async (request, reply) => {
  try {
    const query = request.query as { ticket?: string | string[] };
    const ticketValue = Array.isArray(query.ticket) ? query.ticket[0] : query.ticket;
    if (!ticketValue) return reply.code(401).send({ error: "Stream ticket required" });
    const ticket = verifyTicket(ticketValue);
    const session = await sessions.get(ticket.sessionId);
    if (!session || session.organizationId !== ticket.organizationId || session.createdBy !== ticket.sub || !live(session)) return reply.code(404).send({ error: "Session unavailable" });
    return { iceServers: getIceServers() };
  } catch (error) { return reply.code(401).send({ error: responseError(error) }); }
});

app.get("/v1/signaling", { websocket: true }, async (socket, request) => {
  const originHeader = request.headers.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  const query = request.query as { ticket?: string | string[] };
  const ticketValue = Array.isArray(query.ticket) ? query.ticket[0] : query.ticket;
  if (!ticketValue) { socket.close(4401, "Stream ticket required"); return; }
  try {
    const ticket = verifyTicket(ticketValue);
    // Packaged Electron agents may send an opaque `null` or `file://` origin.
    // Permit that only for a host ticket bound to a device-bridge session.
    // Normal browser viewers/hosts must use an explicitly configured web origin.
    if (!origin || !config.webOrigins.includes(origin)) {
      const localAgentOrigin = origin === "null" || origin === "file://" || origin === undefined;
      const session = localAgentOrigin && ticket.role === "host" && ticket.deviceId ? await sessions.get(ticket.sessionId) : undefined;
      if (!session || session.adapter !== "device-bridge" || session.metadata?.deviceId !== ticket.deviceId || session.organizationId !== ticket.organizationId || session.createdBy !== ticket.sub) {
        socket.close(4403, "Origin is not allowed");
        return;
      }
    }
    await signalHub.join(socket, ticket);
  } catch (error) { request.log.warn({ err: error }, "Rejected signaling connection"); socket.close(4401, "Invalid stream ticket"); }
});

app.setErrorHandler((error, _request, reply) => { app.log.error(error); reply.code(500).send({ error: "Internal control-plane error" }); });
try { await app.listen({ port: config.port, host: config.host }); }
catch (error) { app.log.error(error); process.exit(1); }
