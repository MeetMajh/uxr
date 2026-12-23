import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";

export interface SessionTicket {
  sub: string;
  organizationId: string;
  sessionId: string;
  role: "host" | "player";
  /** Present only for host tickets delivered to a paired device bridge. */
  deviceId?: string;
  exp: number;
  aud: "uxr-session";
}
function b64url(value: string | Buffer): string { return Buffer.from(value).toString("base64url"); }
function sign(input: string): string { return createHmac("sha256", config.signingSecret).update(input).digest("base64url"); }
export function issueTicket(payload: Omit<SessionTicket, "exp" | "aud">, ttlSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ ...payload, aud: "uxr-session", exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  const input = `${header}.${body}`;
  return `${input}.${sign(input)}`;
}
export function verifyTicket(token: string): SessionTicket {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed stream ticket");
  const content = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(sign(content));
  const received = Buffer.from(parts[2]);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw new Error("Invalid stream ticket signature");
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as SessionTicket;
  if (payload.aud !== "uxr-session" || payload.exp <= Math.floor(Date.now() / 1000)) throw new Error("Stream ticket expired or invalid audience");
  if (!payload.sub || !payload.organizationId || !payload.sessionId || !["host", "player"].includes(payload.role)) throw new Error("Invalid stream ticket claims");
  if (payload.deviceId !== undefined && (payload.role !== "host" || typeof payload.deviceId !== "string" || !payload.deviceId.startsWith("dev_"))) throw new Error("Invalid device-bound ticket claims");
  return payload;
}
