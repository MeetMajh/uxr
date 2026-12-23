import { Buffer } from "node:buffer";
import type WebSocket from "ws";
import type { SessionRepository } from "./repository.js";
import type { SessionTicket } from "./tickets.js";
import type { SignalMessage } from "@uxr/contracts";

type Role = "host" | "player";
interface PeerRoom {
  host?: WebSocket;
  player?: WebSocket;
  pendingForHost: SignalMessage[];
  pendingForPlayer: SignalMessage[];
}
const OPEN = 1;
const MAX_PENDING = 64;
const MAX_MESSAGE_BYTES = 16_384;

export class SignalHub {
  private readonly rooms = new Map<string, PeerRoom>();
  private readonly sessions: SessionRepository;
  private readonly onHostSessionFailed?: (sessionId: string) => void | Promise<void>;
  private readonly hostRecoveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly hostRecoveryGraceMs: number;

  constructor(sessions: SessionRepository, onHostSessionFailed?: (sessionId: string) => void | Promise<void>, hostRecoveryGraceMs = 45_000) {
    this.sessions = sessions;
    this.onHostSessionFailed = onHostSessionFailed;
    this.hostRecoveryGraceMs = Math.max(1, hostRecoveryGraceMs);
  }
  private room(sessionId: string): PeerRoom {
    let room = this.rooms.get(sessionId);
    if (!room) { room = { pendingForHost: [], pendingForPlayer: [] }; this.rooms.set(sessionId, room); }
    return room;
  }
  private send(socket: WebSocket | undefined, message: SignalMessage): boolean {
    if (!socket || socket.readyState !== OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }
  private relay(sessionId: string, target: Role, message: SignalMessage): void {
    const room = this.room(sessionId);
    if (!this.send(room[target], message)) {
      const queue = target === "host" ? room.pendingForHost : room.pendingForPlayer;
      if (queue.length < MAX_PENDING) queue.push(message);
    }
  }
  private flush(room: PeerRoom, role: Role): void {
    const socket = room[role];
    const queue = role === "host" ? room.pendingForHost : room.pendingForPlayer;
    if (!socket || socket.readyState !== OPEN) return;
    while (queue.length) this.send(socket, queue.shift()!);
  }
  async join(socket: WebSocket, ticket: SessionTicket): Promise<void> {
    const session = await this.sessions.get(ticket.sessionId);
    if (!session || session.organizationId !== ticket.organizationId || session.createdBy !== ticket.sub || ["ended", "failed", "stopping"].includes(session.status)) {
      socket.close(4404, "Session unavailable"); return;
    }
    if (session.adapter === "device-bridge" && ticket.role === "host" && session.metadata?.deviceId !== ticket.deviceId) {
      socket.close(4403, "Host ticket is not bound to this paired device"); return;
    }
    if (session.adapter !== "device-bridge" && ticket.deviceId) {
      socket.close(4403, "Unexpected device-bound host ticket"); return;
    }
    if (Date.parse(session.expiresAt) <= Date.now()) {
      await this.sessions.update(session.id, { status: "ended", endedAt: new Date().toISOString() });
      socket.close(4408, "Session expired"); return;
    }
    const room = this.room(session.id);
    const role = ticket.role;
    const existing = room[role];
    if (role === "host") {
      const recoveryTimer = this.hostRecoveryTimers.get(session.id);
      if (recoveryTimer) clearTimeout(recoveryTimer);
      this.hostRecoveryTimers.delete(session.id);
    }
    // Register the replacement before closing the previous socket so its delayed
    // close event cannot incorrectly affect the new host/player session.
    room[role] = socket;
    if (existing && existing.readyState === OPEN) existing.close(4409, `A ${role} is already connected`);
    this.flush(room, role);
    if (role === "host") {
      await this.sessions.update(session.id, { status: "connecting" });
      this.send(room.player, { type: "host-ready" });
    } else if (room.host?.readyState === OPEN) this.send(room.player, { type: "host-ready" });

    socket.on("message", async (raw: WebSocket.RawData) => {
      const text = Array.isArray(raw) ? Buffer.concat(raw).toString("utf8") : raw instanceof ArrayBuffer ? Buffer.from(raw).toString("utf8") : Buffer.from(raw as Uint8Array).toString("utf8");
      if (Buffer.byteLength(text, "utf8") > MAX_MESSAGE_BYTES) { socket.close(4400, "Signal message too large"); return; }
      let message: Record<string, unknown>;
      try { message = JSON.parse(text) as Record<string, unknown>; } catch { socket.close(4400, "Invalid JSON signal"); return; }
      if (message.type === "offer" && role === "player" && message.description && typeof message.description === "object") {
        await this.sessions.update(session.id, { status: "connecting" });
        this.relay(session.id, "host", { type: "offer", description: message.description as RTCSessionDescriptionInit });
      } else if (message.type === "answer" && role === "host" && message.description && typeof message.description === "object") {
        await this.sessions.update(session.id, { status: "active" });
        this.relay(session.id, "player", { type: "answer", description: message.description as RTCSessionDescriptionInit });
      } else if (message.type === "ice" && message.candidate && typeof message.candidate === "object") {
        this.relay(session.id, role === "host" ? "player" : "host", { type: "ice", candidate: message.candidate as RTCIceCandidateInit });
      } else if (message.type === "host-ready" && role === "host") this.send(room.player, { type: "host-ready" });
      else socket.send(JSON.stringify({ type: "error", message: "Signal type is not permitted for this role" } satisfies SignalMessage));
    });

    socket.on("error", () => { if (socket.readyState === OPEN) socket.close(1011, "Signaling socket error"); });
    socket.on("close", async () => {
      // An older socket may close after it has been replaced by a reconnecting peer.
      // Only the currently registered socket is allowed to affect session lifecycle.
      const wasCurrentPeer = room[role] === socket;
      if (wasCurrentPeer) room[role] = undefined;
      if (wasCurrentPeer) this.relay(session.id, role === "host" ? "player" : "host", { type: "peer-disconnected" });
      if (!room.host && !room.player) this.rooms.delete(session.id);
      if (role === "host" && wasCurrentPeer) {
        // A host network flap should not immediately destroy a live session.
        // The paired device can request a fresh, device-bound ticket and rejoin.
        const timer = setTimeout(async () => {
          this.hostRecoveryTimers.delete(session.id);
          const currentRoom = this.rooms.get(session.id);
          if (currentRoom?.host?.readyState === OPEN) return;
          const latest = await this.sessions.get(session.id);
          if (latest && !["ended", "stopping", "failed"].includes(latest.status)) {
            await this.sessions.update(session.id, { status: "failed", endedAt: new Date().toISOString() });
            await this.onHostSessionFailed?.(session.id);
          }
          if (currentRoom && !currentRoom.host && !currentRoom.player) this.rooms.delete(session.id);
        }, this.hostRecoveryGraceMs);
        timer.unref?.();
        this.hostRecoveryTimers.set(session.id, timer);
      }
    });
  }
  async endSession(sessionId: string): Promise<void> {
    const recoveryTimer = this.hostRecoveryTimers.get(sessionId);
    if (recoveryTimer) clearTimeout(recoveryTimer);
    this.hostRecoveryTimers.delete(sessionId);
    const room = this.rooms.get(sessionId);
    if (!room) return;
    this.send(room.host, { type: "session-ended" });
    this.send(room.player, { type: "session-ended" });
    room.host?.close(4000, "Session ended");
    room.player?.close(4000, "Session ended");
    this.rooms.delete(sessionId);
  }
}
