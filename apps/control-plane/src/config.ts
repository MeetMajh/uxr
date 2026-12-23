function list(value: string | undefined, fallback: string[] = []): string[] {
  return value ? value.split(",").map((part) => part.trim()).filter(Boolean) : fallback;
}

const authMode = process.env.AUTH_MODE ?? "development";
if (!(["development", "oidc"] as string[]).includes(authMode)) throw new Error("AUTH_MODE must be development or oidc");
const storageMode = process.env.STORAGE_MODE ?? "memory";
if (!(["memory", "supabase"] as string[]).includes(storageMode)) throw new Error("STORAGE_MODE must be memory or supabase");
const signingSecret = process.env.JWT_SIGNING_SECRET ?? (authMode === "development" ? "local-only-uxr-secret-change-before-production-2026" : "");
if (signingSecret.length < 32) throw new Error("JWT_SIGNING_SECRET must contain at least 32 characters");

export const config = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? "0.0.0.0",
  webOrigins: list(process.env.WEB_ORIGIN, ["http://localhost:5173"]),
  apiPublicOrigin: process.env.API_PUBLIC_ORIGIN ?? `http://localhost:${Number(process.env.PORT ?? 8787)}`,
  authMode,
  devAccessToken: process.env.DEV_ACCESS_TOKEN ?? "dev:demo-user:demo-organization",
  signingSecret,
  sessionTtlMinutes: Math.max(5, Math.min(240, Number(process.env.SESSION_TTL_MINUTES ?? 90))),
  ticketTtlSeconds: Math.max(60, Math.min(900, Number(process.env.STREAM_TICKET_TTL_SECONDS ?? 600))),
  oidcIssuer: process.env.OIDC_ISSUER ?? "",
  oidcJwksUrl: process.env.OIDC_JWKS_URL ?? "",
  oidcAudience: process.env.OIDC_AUDIENCE ?? "",
  oidcOrganizationClaim: process.env.OIDC_ORGANIZATION_CLAIM ?? "organization_id",
  oidcRolesClaim: process.env.OIDC_ROLES_CLAIM ?? "roles",
  oidcScopesClaim: process.env.OIDC_SCOPES_CLAIM ?? "scope",
  storageMode,
  supabaseUrl: process.env.SUPABASE_URL ?? "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  stunUrls: list(process.env.STUN_URLS, ["stun:stun.l.google.com:19302"]),
  turnUrl: process.env.TURN_URL ?? "",
  turnUsername: process.env.TURN_USERNAME ?? "",
  turnCredential: process.env.TURN_CREDENTIAL ?? ""
};

if (config.authMode === "oidc" && (!config.oidcIssuer || !config.oidcJwksUrl || !config.oidcAudience)) {
  throw new Error("OIDC_ISSUER, OIDC_JWKS_URL and OIDC_AUDIENCE are required in oidc mode");
}
if (config.storageMode === "supabase" && (!config.supabaseUrl || !config.supabaseServiceRoleKey)) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in supabase storage mode");
}

export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = config.stunUrls.map((url) => ({ urls: url }));
  if (config.turnUrl && config.turnUsername && config.turnCredential) {
    servers.push({ urls: config.turnUrl, username: config.turnUsername, credential: config.turnCredential });
  }
  return servers;
}
