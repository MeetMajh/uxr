import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { SignalHub } from "../src/signal-hub.js";
import type { ExperienceSession } from "@uxr/contracts";

class FakeSocket extends EventEmitter {
  readyState = 1;
  readonly sent: unknown[] = [];
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  close(): void {
    this.readyState = 3;
    queueMicrotask(() => this.emit("close"));
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("replaced host socket cannot fail the active host session; current host close releases it", async () => {
  const session: ExperienceSession = {
    id: "session-1", organizationId: "org-1", resourceId: "resource-1",
    adapter: "device-bridge", deliveryAdapterId: "peer-webrtc", status: "awaiting_host",
    createdBy: "user-1", createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(), metadata: { deviceId: "dev_1" }
  };
  const repository = {
    async get(id: string) { return id === session.id ? session : undefined; },
    async update(_id: string, patch: Partial<ExperienceSession>) {
      Object.assign(session, patch);
      return session;
    }
  };
  const failed: string[] = [];
  const hub = new SignalHub(repository as never, (sessionId) => failed.push(sessionId), 25);
  const ticket = {
    sub: "user-1", organizationId: "org-1", sessionId: "session-1",
    role: "host" as const, deviceId: "dev_1", exp: Math.floor(Date.now() / 1000) + 60, aud: "uxr-session" as const
  };

  const first = new FakeSocket();
  await hub.join(first as never, ticket);
  const replacement = new FakeSocket();
  await hub.join(replacement as never, ticket);
  await tick();

  assert.equal(session.status, "connecting");
  assert.deepEqual(failed, []);

  replacement.close();
  await tick();
  assert.equal(session.status, "connecting");
  assert.deepEqual(failed, []);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(session.status, "failed");
  assert.deepEqual(failed, ["session-1"]);
});


test("host reconnect within recovery grace preserves the session", async () => {
  const session: ExperienceSession = {
    id: "session-recover", organizationId: "org-1", resourceId: "resource-1",
    adapter: "device-bridge", deliveryAdapterId: "peer-webrtc", status: "active",
    createdBy: "user-1", createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(), metadata: { deviceId: "dev_2" }
  };
  const repository = {
    async get(id: string) { return id === session.id ? session : undefined; },
    async update(_id: string, patch: Partial<ExperienceSession>) { Object.assign(session, patch); return session; }
  };
  const failed: string[] = [];
  const hub = new SignalHub(repository as never, (id) => failed.push(id), 30);
  const ticket = {
    sub: "user-1", organizationId: "org-1", sessionId: session.id,
    role: "host" as const, deviceId: "dev_2", exp: Math.floor(Date.now() / 1000) + 60, aud: "uxr-session" as const
  };
  const first = new FakeSocket();
  await hub.join(first as never, ticket);
  first.close();
  await tick();
  const recovered = new FakeSocket();
  await hub.join(recovered as never, ticket);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.notEqual(session.status, "failed");
  assert.deepEqual(failed, []);
  await hub.endSession(session.id);
});
