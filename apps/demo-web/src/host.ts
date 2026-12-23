const canvas = document.getElementById("game") as HTMLCanvasElement | null;
const stateLabel = document.getElementById("state") as HTMLSpanElement | null;
if (!canvas || !stateLabel) throw new Error("Game host canvas is unavailable");
const context = canvas.getContext("2d");
if (!context) throw new Error("Canvas 2D context is unavailable");

const params = new URLSearchParams(location.hash.replace(/^#/, ""));
const ticket = params.get("ticket");
const apiOrigin = (params.get("api") ?? "http://localhost:8787").replace(/\/$/, "");
if (!ticket) throw new Error("Missing one-time host ticket");

const keys = new Set<string>();
let player = { x: 640, y: 560, speed: 5.2 };
let score = 0;
let frame = 0;
let connected = false;
let pc: RTCPeerConnection | undefined;
let signaling: WebSocket | undefined;
let inputChannel: RTCDataChannel | undefined;
let remoteDescriptionSet = false;
const pendingIceCandidates: RTCIceCandidateInit[] = [];
let lastCollect = 0;
let stars = Array.from({ length: 90 }, (_, i) => ({ x: (i * 137.5) % canvas.width, y: (i * 71.3) % canvas.height, r: (i % 3) + 1, speed: 0.6 + (i % 5) * 0.25 }));
let collectibles = Array.from({ length: 9 }, (_, i) => ({ x: 130 + i * 130, y: 120 + (i % 3) * 65, active: true }));

function paint() {
  const w = canvas!.width;
  const h = canvas!.height;
  const ctx = context!;
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#101a39");
  bg.addColorStop(1, "#080d1b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Moving star field and horizon make the game output visibly dynamic.
  ctx.fillStyle = "#8aa6df";
  for (const star of stars) {
    ctx.globalAlpha = 0.25 + Math.sin(frame / 22 + star.x) * 0.16;
    ctx.fillRect(star.x, star.y, star.r, star.r);
    star.y += star.speed;
    if (star.y > h) star.y = -3;
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#17264b";
  ctx.beginPath(); ctx.moveTo(0, 390); ctx.lineTo(160, 275); ctx.lineTo(270, 390); ctx.lineTo(420, 245); ctx.lineTo(600, 390); ctx.lineTo(790, 250); ctx.lineTo(970, 390); ctx.lineTo(1120, 290); ctx.lineTo(1280, 390); ctx.lineTo(1280, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#314d8e"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, 390); ctx.lineTo(160, 275); ctx.lineTo(270, 390); ctx.lineTo(420, 245); ctx.lineTo(600, 390); ctx.lineTo(790, 250); ctx.lineTo(970, 390); ctx.lineTo(1120, 290); ctx.lineTo(1280, 390); ctx.stroke();

  // Neon game lane.
  ctx.fillStyle = "#0e1630";
  ctx.beginPath(); ctx.moveTo(350, 720); ctx.lineTo(520, 390); ctx.lineTo(760, 390); ctx.lineTo(930, 720); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#25d7c3"; ctx.lineWidth = 5; ctx.shadowBlur = 16; ctx.shadowColor = "#25d7c3";
  ctx.beginPath(); ctx.moveTo(350, 720); ctx.lineTo(520, 390); ctx.moveTo(930, 720); ctx.lineTo(760, 390); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#5b75c5"; ctx.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    const y = ((i * 100 + frame * 4) % 390) + 390;
    const t = (y - 390) / 330;
    const half = 15 + t * 90;
    ctx.beginPath(); ctx.moveTo(640 - half, y); ctx.lineTo(640 + half, y); ctx.stroke();
  }

  // Collectibles.
  for (const item of collectibles) {
    if (!item.active) continue;
    ctx.fillStyle = "#ffc86b"; ctx.shadowColor = "#ffc86b"; ctx.shadowBlur = 20;
    ctx.beginPath(); ctx.arc(item.x, item.y, 12, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    if (Math.hypot(player.x - item.x, player.y - item.y) < 35) {
      item.active = false;
      score += 10;
      lastCollect = frame;
    }
  }
  if (collectibles.every((item) => !item.active)) {
    collectibles = Array.from({ length: 9 }, (_, i) => ({ x: 130 + i * 130, y: 120 + (i % 3) * 65, active: true }));
  }

  // Player ship.
  ctx.save(); ctx.translate(player.x, player.y);
  ctx.shadowColor = "#55e8db"; ctx.shadowBlur = 24;
  ctx.fillStyle = "#e8ffff";
  ctx.beginPath(); ctx.moveTo(0, -29); ctx.lineTo(24, 22); ctx.lineTo(0, 13); ctx.lineTo(-24, 22); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#20d8c4"; ctx.beginPath(); ctx.moveTo(0, 10); ctx.lineTo(9, 37 + Math.sin(frame / 3) * 5); ctx.lineTo(-9, 37 + Math.sin(frame / 3) * 5); ctx.closePath(); ctx.fill();
  ctx.restore();

  ctx.fillStyle = "#eaf1ff"; ctx.font = "700 24px system-ui"; ctx.fillText("NEON RUNNER", 40, 54);
  ctx.fillStyle = "#89a0ca"; ctx.font = "14px system-ui"; ctx.fillText("MOVE  ·  COLLECT THE LIGHTS  ·  STAY IN THE LANE", 40, 82);
  ctx.textAlign = "right"; ctx.fillStyle = "#ffc86b"; ctx.font = "700 28px system-ui"; ctx.fillText(`SCORE ${String(score).padStart(4, "0")}`, 1238, 56); ctx.textAlign = "left";
  if (frame - lastCollect < 55 && frame > 0) {
    ctx.fillStyle = "#ffc86b"; ctx.font = "700 19px system-ui"; ctx.fillText("+10", player.x + 30, player.y - 18);
  }
  frame++;
}

function update() {
  const up = keys.has("ArrowUp") || keys.has("w");
  const down = keys.has("ArrowDown") || keys.has("s");
  const left = keys.has("ArrowLeft") || keys.has("a");
  const right = keys.has("ArrowRight") || keys.has("d");
  if (up) player.y -= player.speed;
  if (down) player.y += player.speed;
  if (left) player.x -= player.speed;
  if (right) player.x += player.speed;
  player.x = Math.max(45, Math.min(canvas!.width - 45, player.x));
  player.y = Math.max(80, Math.min(canvas!.height - 40, player.y));
  paint();
  requestAnimationFrame(update);
}

async function startWebRtc() {
  const configResponse = await fetch(`${apiOrigin}/v1/stream-config?ticket=${encodeURIComponent(ticket!)}`);
  if (!configResponse.ok) throw new Error("Could not load stream network configuration");
  const networkConfig = await configResponse.json() as { iceServers: RTCIceServer[] };
  pc = new RTCPeerConnection({ iceServers: networkConfig.iceServers });
  const stream = canvas!.captureStream(60);
  for (const track of stream.getTracks()) pc.addTrack(track, stream);
  pc.onicecandidate = (event) => {
    if (event.candidate && signaling?.readyState === WebSocket.OPEN) {
      signaling.send(JSON.stringify({ type: "ice", candidate: event.candidate.toJSON() }));
    }
  };
  pc.ondatachannel = (event) => {
    inputChannel = event.channel;
    inputChannel.onopen = () => { connected = true; stateLabel!.textContent = "Player connected · sending live game"; };
    inputChannel.onmessage = (messageEvent) => {
      try {
        const input = JSON.parse(String(messageEvent.data)) as { version?: number; type?: string; keys?: string[]; axes?: number[]; buttons?: number[] };
        if (input.version !== 1) return;
        if (input.type === "key_state" && Array.isArray(input.keys)) {
          keys.clear();
          for (const key of input.keys) if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", " "].includes(key)) keys.add(key);
        } else if (input.type === "gamepad" && Array.isArray(input.axes)) {
          keys.clear();
          const x = input.axes[0] ?? 0; const y = input.axes[1] ?? 0;
          if (y < -0.25) keys.add("ArrowUp"); if (y > 0.25) keys.add("ArrowDown");
          if (x < -0.25) keys.add("ArrowLeft"); if (x > 0.25) keys.add("ArrowRight");
          if ((input.buttons?.[0] ?? 0) > 0.5) keys.add(" ");
        }
      } catch { /* Ignore malformed game input; never execute arbitrary messages. */ }
    };
    inputChannel.onclose = () => { connected = false; keys.clear(); };
  };
  pc.onconnectionstatechange = () => {
    if (pc?.connectionState === "connected") {
      connected = true;
      stateLabel!.textContent = "Player connected · WebRTC stream active";
    }
  };

  const wsUrl = new URL("/v1/signaling", apiOrigin);
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
  wsUrl.searchParams.set("ticket", ticket!);
  signaling = new WebSocket(wsUrl);
  signaling.onopen = () => {
    stateLabel!.textContent = "Host connected · waiting for player";
    signaling?.send(JSON.stringify({ type: "host-ready" }));
  };
  signaling.onmessage = async (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>;
    if (message.type === "offer" && message.description) {
      await pc!.setRemoteDescription(message.description as RTCSessionDescriptionInit);
      remoteDescriptionSet = true;
      while (pendingIceCandidates.length) {
        try { await pc!.addIceCandidate(pendingIceCandidates.shift()!); } catch (error) { console.warn("Ignored queued ICE candidate", error); }
      }
      const answer = await pc!.createAnswer();
      await pc!.setLocalDescription(answer);
      signaling?.send(JSON.stringify({ type: "answer", description: pc!.localDescription }));
    } else if (message.type === "ice" && message.candidate) {
      const candidate = message.candidate as RTCIceCandidateInit;
      if (!remoteDescriptionSet) pendingIceCandidates.push(candidate);
      else { try { await pc?.addIceCandidate(candidate); } catch (error) { console.warn("Ignored ICE candidate", error); } }
    } else if (message.type === "peer-disconnected") {
      stateLabel!.textContent = "Player disconnected · host remains available";
      connected = false;
    } else if (message.type === "session-ended") {
      stateLabel!.textContent = "Session ended";
      signaling?.close();
      pc?.close();
    }
  };
  signaling.onerror = () => { stateLabel!.textContent = "Signaling error"; };
}

paint();
requestAnimationFrame(update);
void startWebRtc().catch((error) => { stateLabel!.textContent = error instanceof Error ? error.message : "Could not start host"; });
