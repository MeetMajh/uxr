import type { FastifyRequest } from "fastify";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { Principal } from "@uxr/contracts";
import { config } from "./config.js";

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") return value.split(/[ ,]+/).filter(Boolean);
  return [];
}

export class AuthService {
  private readonly jwks = config.authMode === "oidc" ? createRemoteJWKSet(new URL(config.oidcJwksUrl)) : undefined;

  async authenticate(request: FastifyRequest, requestedOrganizationId?: string): Promise<Principal> {
    const authorizationHeader = request.headers.authorization;
    const authorization = Array.isArray(authorizationHeader) ? authorizationHeader[0] : authorizationHeader;
    if (!authorization?.startsWith("Bearer ")) throw new Error("Bearer access token required");
    const token = authorization.slice("Bearer ".length);

    if (config.authMode === "development") {
      if (token !== config.devAccessToken) throw new Error("Invalid development token");
      const match = /^dev:([a-zA-Z0-9._-]{2,80}):([a-zA-Z0-9._-]{2,80})$/.exec(token);
      if (!match) throw new Error("Development token must be dev:user:organization");
      const [, userId, organizationId] = match;
      if (requestedOrganizationId && requestedOrganizationId !== organizationId) throw new Error("Organization mismatch");
      return { userId, organizationIds: [organizationId], roles: ["organization_admin"], scopes: ["*"] };
    }

    const { payload } = await jwtVerify(token, this.jwks!, {
      issuer: config.oidcIssuer,
      audience: config.oidcAudience
    });
    return this.principalFromClaims(payload, requestedOrganizationId);
  }

  private principalFromClaims(payload: JWTPayload, requestedOrganizationId?: string): Principal {
    if (!payload.sub) throw new Error("OIDC token is missing subject");
    const rawOrg = payload[config.oidcOrganizationClaim];
    const organizationIds = asStringArray(rawOrg);
    if (organizationIds.length === 0) throw new Error(`OIDC token is missing ${config.oidcOrganizationClaim} membership claim`);
    if (requestedOrganizationId && !organizationIds.includes(requestedOrganizationId)) throw new Error("User is not a member of the requested organization");
    if (!requestedOrganizationId && organizationIds.length !== 1) throw new Error("x-organization-id is required when the token contains multiple organizations");
    const roles = asStringArray(payload[config.oidcRolesClaim]);
    const scopeClaim = payload[config.oidcScopesClaim];
    const scopes = typeof scopeClaim === "string" ? scopeClaim.split(" ").filter(Boolean) : asStringArray(scopeClaim);
    return { userId: payload.sub, organizationIds, roles, scopes, issuer: payload.iss };
  }

  canManageOrganization(principal: Principal): boolean {
    return principal.roles.includes("organization_admin") || principal.roles.includes("platform_admin") || principal.scopes.includes("resources:write");
  }

  canManageSession(principal: Principal): boolean {
    return this.canManageOrganization(principal) || principal.scopes.includes("sessions:manage");
  }
}
