# MAJH integration adapter

MAJH is an integration customer, not a dependency of UXR core. This connector translates MAJH's identity and tenant context into the neutral UXR principal/organization contract.

## Identity mapping

- MAJH authenticated user → UXR `Principal.userId`.
- MAJH organization/tenant → UXR `Principal.organizationIds` / `x-organization-id`.
- MAJH role and permission decision → UXR roles/scopes or an external membership authorization adapter.
- MAJH event, tournament or venue → UXR resource metadata/session metadata, not UXR organization identity.

Do not hardcode MAJH table names, `organization_members`, `tenant_slug`, reward policy or legal entity details into the UXR core. Keep any database RPC or role translation in this integration.

## Browser integration

The MAJH app obtains its own user's access token and selected organization context, then initializes `ExperienceClient` using the UXR API endpoint. The access token must be a UXR audience token, or an API gateway/token-exchange service must validate the MAJH session and mint a short-lived UXR-scoped token. Do not pass a Supabase service-role key or an unverified user ID.

## Event use cases

- In-world screen: mount the same UXR player on a virtual venue screen.
- Tournament: create a game session for a qualified player; spectator delivery later uses an SFU.
- Expo booth: embed a customer-approved product demo session.
- Workshop: allocate separate training workspaces and expire them after the session.

## Independent operation

The product must build and run without this folder. This folder may be removed without changing `packages/contracts`, `apps/control-plane` or `packages/web-sdk`.
