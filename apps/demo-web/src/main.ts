import type { CreateSessionResponse, ResourceManifest } from "@uxr/contracts";
import { ExperienceClient, type ExperiencePlayer } from "@uxr/web-sdk";
import "./styles.css";

const byId = <T extends HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing UI element: ${id}`);
  return node as T;
};
const apiInput = byId<HTMLInputElement>("api-origin");
const tokenInput = byId<HTMLInputElement>("access-token");
const organizationInput = byId<HTMLInputElement>("organization-id");
const startButton = byId<HTMLButtonElement>("start-button");
const stopButton = byId<HTMLButtonElement>("stop-button");
const statusLine = byId<HTMLDivElement>("status-line");
const connectionLabel = byId<HTMLSpanElement>("connection-label");
const sessionIdLabel = byId<HTMLSpanElement>("session-id");
const emptyState = byId<HTMLDivElement>("empty-state");
const stageOverlay = byId<HTMLDivElement>("stage-overlay");
const video = byId<HTMLVideoElement>("experience-video");
const stage = byId<HTMLDivElement>("stage");
const touchControls = byId<HTMLDivElement>("touch-controls");
const hostLink = byId<HTMLDivElement>("host-link");
const qualityPill = byId<HTMLSpanElement>("quality-pill");
const resourceList = byId<HTMLDivElement>("resource-list");
const resourceCount = byId<HTMLSpanElement>("resource-count");
const deviceTargetWrap = byId<HTMLDivElement>("device-target-wrap");
const deviceTarget = byId<HTMLSelectElement>("device-target");
const deviceTargetNote = byId<HTMLParagraphElement>("device-target-note");
const deviceApplicationWrap = byId<HTMLDivElement>("device-application-wrap");
const deviceApplication = byId<HTMLSelectElement>("device-application");
const deviceApplicationNote = byId<HTMLParagraphElement>("device-application-note");

if (window.UXR_CONFIG) {
  tokenInput.value = window.UXR_CONFIG.accessToken;
  organizationInput.value = window.UXR_CONFIG.organizationId;
  if (window.UXR_CONFIG.apiOrigin) apiInput.value = window.UXR_CONFIG.apiOrigin;
}

let client = new ExperienceClient({ apiOrigin: apiInput.value, accessToken: tokenInput.value, organizationId: organizationInput.value });
let resources: ResourceManifest[] = [];
let selectedResourceId = "neon-runner";
let activeSession: CreateSessionResponse | undefined;
let player: ExperiencePlayer | undefined;
let availableDevices: Array<{ deviceId: string; name: string; platform: "windows" | "macos"; online: boolean; status: string }> = [];
let hostWindow: Window | null = null;
const keyForDirection: Record<string, string> = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };

function setStatus(message: string, state = "neutral") {
  statusLine.textContent = message;
  statusLine.dataset.state = state;
}
function updateConnection(message: string) { connectionLabel.textContent = message; }

function renderResources(): void {
  resourceList.replaceChildren();
  for (const resource of resources) {
    const available = resource.availability === "available" && resource.rights.status === "approved";
    const button = document.createElement("button");
    button.type = "button";
    button.className = `game-card resource-card${resource.resourceId === selectedResourceId ? " selected" : ""}${!available ? " unavailable" : ""}`;
    button.disabled = !available;
    button.dataset.resourceId = resource.resourceId;
    const art = document.createElement("div");
    art.className = "game-art";
    const grid = document.createElement("div"); grid.className = "art-grid";
    const sun = document.createElement("div"); sun.className = "art-sun";
    const track = document.createElement("div"); track.className = "art-track";
    const artLabel = document.createElement("span"); artLabel.className = "art-label"; artLabel.textContent = resource.resourceType.replaceAll("_", " ").toUpperCase();
    art.append(grid, sun, track, artLabel);
    const info = document.createElement("div"); info.className = "game-info";
    const titleBlock = document.createElement("div");
    const title = document.createElement("strong"); title.textContent = resource.name;
    const description = document.createElement("span"); description.textContent = available ? resource.description : `${resource.execution.adapter} · ${resource.availability.replaceAll("_", " ")} · rights ${resource.rights.status.replaceAll("_", " ")}`;
    titleBlock.append(title, description);
    const marker = document.createElement("span"); marker.className = available ? "check" : "soon"; marker.textContent = available ? "✓" : "PLANNED";
    info.append(titleBlock, marker);
    button.append(art, info);
    button.addEventListener("click", () => {
      if (!available || activeSession) return;
      selectedResourceId = resource.resourceId;
      renderResources();
      updateDeviceChooser();
      setStatus(`${resource.name} selected. Start when ready.`, "neutral");
    });
    resourceList.append(button);
  }
  resourceCount.textContent = `${resources.filter((resource) => resource.availability === "available").length} AVAILABLE`;
  updateDeviceChooser();
}

async function loadResources(): Promise<void> {
  try {
    const response = await client.listResources();
    resources = response.resources;
    await loadDeviceTargets();
    if (!resources.some((resource) => resource.resourceId === selectedResourceId && resource.availability === "available")) {
      selectedResourceId = resources.find((resource) => resource.availability === "available")?.resourceId ?? "";
    }
    renderResources();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not load resource catalogue", "error");
    resourceCount.textContent = "OFFLINE";
  }
}

async function loadDeviceTargets(): Promise<void> {
  try {
    const response = await fetch(`${apiInput.value.replace(/\/$/, "")}/v1/device-bridge/devices`, {
      headers: { Authorization: `Bearer ${tokenInput.value}`, "x-organization-id": organizationInput.value }
    });
    if (!response.ok) throw new Error("Could not load paired devices");
    const result = await response.json() as { devices: Array<{ deviceId: string; name: string; platform: "windows" | "macos"; online: boolean; status: string }> };
    availableDevices = result.devices.filter((device) => device.status === "active");
  } catch { availableDevices = []; }
  updateDeviceChooser();
}


async function loadDeviceApplications(deviceId: string): Promise<void> {
  deviceApplicationWrap.hidden = false;
  deviceApplication.replaceChildren();
  const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "Loading approved applications…"; deviceApplication.append(placeholder);
  try {
    const response = await fetch(`${apiInput.value.replace(/\/$/, "")}/v1/device-bridge/devices/${encodeURIComponent(deviceId)}/applications`, {
      headers: { Authorization: `Bearer ${tokenInput.value}`, "x-organization-id": organizationInput.value }
    });
    if (!response.ok) throw new Error("Could not load the device application library");
    const result = await response.json() as { applications: Array<{ applicationId: string; name: string; publisher?: string; authorization: string }> };
    const approved = result.applications.filter((app) => app.authorization === "approved");
    deviceApplication.replaceChildren();
    const empty = document.createElement("option"); empty.value = ""; empty.textContent = "Choose an approved application"; deviceApplication.append(empty);
    for (const app of approved) {
      const option = document.createElement("option"); option.value = app.applicationId;
      option.textContent = `${app.name}${app.publisher ? ` · ${app.publisher}` : ""}`; deviceApplication.append(option);
    }
    deviceApplicationNote.textContent = approved.length ? `${approved.length} approved applications. The PC owner must still confirm the local launch and capture.` : "No approved applications. Use Manage apps in the Device Bridge dashboard to approve one.";
  } catch (error) { deviceApplicationNote.textContent = error instanceof Error ? error.message : "Could not load application library"; }
}

function updateDeviceChooser(): void {
  const resource = resources.find((item) => item.resourceId === selectedResourceId);
  const isDeviceBridge = resource?.execution.adapter === "device-bridge";
  deviceTargetWrap.hidden = !isDeviceBridge;
  if (!isDeviceBridge) return;
  const previous = deviceTarget.value;
  deviceTarget.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = ""; placeholder.textContent = "Select a paired Windows or Mac host";
  deviceTarget.append(placeholder);
  const requiredPlatform = resource?.execution.runtime;
  const compatibleDevices = availableDevices.filter((device) => !requiredPlatform || device.platform === requiredPlatform);
  for (const device of compatibleDevices) {
    const option = document.createElement("option");
    option.value = device.deviceId; option.textContent = `${device.name} · ${device.platform} · ${device.online ? "ONLINE" : "OFFLINE"}`;
    option.disabled = !device.online;
    deviceTarget.append(option);
  }
  if (availableDevices.some((device) => device.deviceId === previous && device.online)) deviceTarget.value = previous;
  const online = compatibleDevices.filter((device) => device.online).length;
  deviceTargetNote.textContent = online ? `${online} desktop host${online === 1 ? "" : "s"} online. The owner must still select and authorize the application window locally.` : "No paired Windows or Mac host is online. Pair one and leave the UXR Device Bridge app running.";
  deviceApplicationWrap.hidden = !deviceTarget.value;
}

async function startExperience(): Promise<void> {
  if (!selectedResourceId) return;
  startButton.disabled = true;
  hostLink.replaceChildren();
  const selectedResource = resources.find((item) => item.resourceId === selectedResourceId);
  // Only reserve a popup for providers that launch a browser host. Device Bridge stays in the local agent.
  hostWindow = selectedResource?.execution.adapter === "device-bridge" ? null : window.open("about:blank", "uxr-execution-host");
  setStatus("Creating organization-scoped experience session…", "working");
  updateConnection("Allocating execution source");
  try {
    const selectedDeviceId = selectedResource?.execution.adapter === "device-bridge" ? deviceTarget.value : undefined;
    if (selectedResource?.execution.adapter === "device-bridge" && !selectedDeviceId) throw new Error("Select an online paired desktop host first.");
    const selectedApplicationId = selectedResource?.execution.adapter === "device-bridge" ? (deviceApplication.value || undefined) : undefined;
    activeSession = await client.createSession(selectedResourceId, { surface: "uxr-demo-web" }, selectedDeviceId, selectedApplicationId);
    sessionIdLabel.textContent = activeSession.session.id.slice(0, 8).toUpperCase();
    stopButton.disabled = false;
    qualityPill.textContent = "WEBRTC / INTERACTIVE";
    if (hostWindow && activeSession.hostLaunchUrl) hostWindow.location.replace(activeSession.hostLaunchUrl);
    else if (activeSession.hostLaunchUrl) {
      const link = document.createElement("a");
      link.href = activeSession.hostLaunchUrl;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "Open the browser execution host ↗";
      hostLink.append(link);
    } else {
      hostWindow?.close();
      hostWindow = null;
      setStatus(activeSession.connectionMode === "device-agent" ? "Session queued on your paired computer. Approve a window in the Device Bridge app." : "The selected provider is provisioning its execution environment…", "working");
    }
    emptyState.classList.add("hidden");
    stageOverlay.classList.add("visible");
    touchControls.classList.add("visible");
    player = client.mountPlayer(activeSession, {
      video,
      keyboardTarget: stage,
      enableGamepad: true,
      inputMode: selectedResource?.execution.adapter === "device-bridge" ? "desktop" : "game",
      onState: (state, detail) => {
        updateConnection(detail ?? state);
        if (["connected", "interactive"].includes(state)) setStatus(detail ?? "Interactive session connected", "success");
        else if (["error", "interrupted", "disconnected"].includes(state)) setStatus(detail ?? state, "error");
        else setStatus(detail ?? state, "working");
      }
    });
    await player.connect();
    stage.focus();
  } catch (error) {
    hostWindow?.close(); hostWindow = null;
    if (activeSession) await client.stopSession(activeSession.session.id).catch(() => undefined);
    await cleanup(false);
    setStatus(error instanceof Error ? error.message : "Could not start experience", "error");
  }
}

async function stopExperience(): Promise<void> {
  if (!activeSession) return;
  stopButton.disabled = true;
  setStatus("Ending session…", "working");
  try { await client.stopSession(activeSession.session.id); }
  catch (error) { setStatus(error instanceof Error ? error.message : "Stop request failed", "error"); }
  await cleanup(true);
  setStatus("Session ended. Select another resource when ready.", "neutral");
}

async function cleanup(resetStatus: boolean): Promise<void> {
  player?.close(); player = undefined;
  hostWindow?.close(); hostWindow = null;
  activeSession = undefined;
  video.srcObject = null;
  emptyState.classList.remove("hidden");
  stageOverlay.classList.remove("visible");
  touchControls.classList.remove("visible");
  startButton.disabled = false;
  stopButton.disabled = true;
  sessionIdLabel.textContent = "Not started";
  qualityPill.textContent = "LOCAL DEMO";
  updateConnection("Ready to launch");
  if (resetStatus) await loadResources();
}

function setupTouchControls(): void {
  touchControls.querySelectorAll<HTMLButtonElement>("button[data-dir]").forEach((button) => {
    const key = keyForDirection[button.dataset.dir ?? ""];
    if (!key) return;
    const dispatch = (type: "keydown" | "keyup", event: Event) => {
      event.preventDefault();
      stage.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));
      button.classList.toggle("pressed", type === "keydown");
    };
    button.addEventListener("pointerdown", (event) => dispatch("keydown", event));
    button.addEventListener("pointerup", (event) => dispatch("keyup", event));
    button.addEventListener("pointercancel", (event) => dispatch("keyup", event));
    button.addEventListener("pointerleave", (event) => dispatch("keyup", event));
  });
}

startButton.addEventListener("click", () => void startExperience());
stopButton.addEventListener("click", () => void stopExperience());
byId<HTMLButtonElement>("fullscreen-button").addEventListener("click", () => {
  const stageElement = byId<HTMLDivElement>("stage");
  if (!document.fullscreenElement) void stageElement.requestFullscreen?.();
  else void document.exitFullscreen?.();
});
byId<HTMLButtonElement>("save-config").addEventListener("click", () => {
  client = new ExperienceClient({ apiOrigin: apiInput.value, accessToken: tokenInput.value, organizationId: organizationInput.value });
  void loadResources();
  setStatus("Connection settings applied.", "success");
});
byId<HTMLButtonElement>("refresh-device-targets").addEventListener("click", () => void loadDeviceTargets());
deviceTarget.addEventListener("change", () => { deviceApplication.value = ""; if (deviceTarget.value) void loadDeviceApplications(deviceTarget.value); else deviceApplicationWrap.hidden = true; });
setupTouchControls();
void loadResources();
