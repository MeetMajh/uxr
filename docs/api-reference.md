# Control-plane API reference

All REST routes except `/healthz` and `/v1/capabilities` require `Authorization: Bearer <access-token>`. Organization-aware routes accept `x-organization-id`; the value must be included in the verified principal's organization memberships.

## `GET /v1/resources`

Returns the resource manifests visible to the selected organization.

## `POST /v1/resources`

Organization-admin-only manifest registration. Uses process memory in local mode and the Supabase `uxr_resource_manifests` table in Supabase mode. Before a resource can be marked `available`, the manifest validator requires `rights.status=approved`; the endpoint also requires a non-empty `rights.evidenceReference` for approved rights.

Request body: `ResourceManifest` from `@uxr/contracts`.

## `POST /v1/sessions`

Request:

```json
{
  "resourceId": "neon-runner",
  "metadata": { "surface": "customer-portal" }
}
```

Response includes `session`, short-lived `hostTicket` and `playerTicket`, `signalingPath`, `iceServers`, `delivery`, `interaction`, and (for browser-peer) `hostLaunchUrl`.

A resource is rejected unless:

- the organization can see it;
- `availability` is `available`;
- its rights status is `approved`;
- its delivery mode is supported by the selected provider; and
- its execution adapter reports `ready`.

## `GET /v1/sessions/:id`

Returns a session only to a principal with membership in its organization.

## `POST /v1/sessions/:id/stop`

The creator or an organization/platform administrator can stop a session. Stop must be idempotent in provider adapters.

## `GET /v1/stream-config?ticket=<short-lived-ticket>`

Validates the signed ticket and returns ICE server configuration.

## `WS /v1/signaling?ticket=<short-lived-ticket>`

Current message types: `host-ready`, `offer`, `answer`, `ice`, `peer-disconnected`, `session-ended`, `error`. The development relay permits one host and one player. It is not an SFU and is not intended for conference audience fan-out.

## Error envelope

```json
{ "error": "Human-readable reason", "code": "OPTIONAL_MACHINE_CODE" }
```

A production API should standardize error codes and include a request/correlation ID in every response.


## Windows Device Bridge endpoints

### Create pairing code
`POST /v1/device-bridge/pairing-codes` with user bearer token and `x-organization-id`. Returns a one-use 12-character code and five-minute expiry.

### Pair a device
`POST /v1/device-bridge/pair` with `{ "pairingCode": "...", "deviceName": "..." }`. Returns a device identifier and a one-time opaque device token. Store the token securely; it cannot be retrieved later.

### List/revoke devices
`GET /v1/device-bridge/devices` lists visible organization devices. `POST /v1/device-bridge/devices/:deviceId/revoke` revokes one.

### Agent command poll and acknowledgement
`POST /v1/device-bridge/commands/next` with `x-uxr-device-token` refreshes the device heartbeat and returns its next leased command. The same command is returned until `POST /v1/device-bridge/commands/:commandId/ack` is called. Device hosts are reserved before asynchronous session provisioning, are single-session, and have expiring session leases.

### Create a device session
`POST /v1/sessions` with `{ "resourceId": "user-pc-application", "deviceId": "dev_..." }`. The browser receives a player ticket; the short-lived host ticket is delivered to the paired device only and is bound to that device ID.

### Stop/unpair from the device
`POST /v1/device-bridge/sessions/:sessionId/stop` stops the named session when it belongs to the authenticated device. `POST /v1/device-bridge/unpair` revokes the device credential and terminates its active sessions.

With `STORAGE_MODE=memory`, the device registry is a single-process development store and must not be used for production. With `STORAGE_MODE=supabase` and migrations `202612170001`, `202612170002` and `202612170003` applied, device pairing, credential hashes, application approvals, device reservations, command queue and session leases use durable database-backed operations and transactional RPCs. This is a source implementation, not proof of a production database deployment: apply and test the migrations on a non-production project, verify service-role-only grants, configure HTTPS/rate limits and perform a multi-replica recovery test before public use.

## Player ticket refresh

`POST /v1/sessions/:id/player-ticket` issues a new short-lived player ticket to the authenticated session creator while the session remains live. The browser SDK calls this before reopening signaling after a disconnect.
