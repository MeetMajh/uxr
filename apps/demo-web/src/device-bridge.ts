import "./styles.css";

const byId = <T extends HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing UI element: ${id}`);
  return node as T;
};
const api = byId<HTMLInputElement>("api-origin");
const token = byId<HTMLInputElement>("access-token");
const organization = byId<HTMLInputElement>("organization-id");
const status = byId<HTMLParagraphElement>("pair-status");
const codeBox = byId<HTMLDivElement>("pair-code");
const list = byId<HTMLDivElement>("device-list");

function headers(): HeadersInit {
  return { Authorization: `Bearer ${token.value}`, "x-organization-id": organization.value, "Content-Type": "application/json" };
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${api.value.replace(/\/$/, "")}${path}`, { ...init, headers: { ...headers(), ...(init.headers ?? {}) } });
  const body = await response.json().catch(() => ({})) as { error?: string } & T;
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

byId<HTMLButtonElement>("save-config").addEventListener("click", () => void loadDevices());
byId<HTMLButtonElement>("create-code").addEventListener("click", async () => {
  codeBox.hidden = true;
  status.textContent = "Generating one-time pairing code…";
  try {
    const result = await request<{ pairingCode: string; expiresAt: string }>("/v1/device-bridge/pairing-codes", { method: "POST", body: "{}" });
    codeBox.textContent = result.pairingCode.match(/.{1,4}/g)?.join("-") ?? result.pairingCode;
    codeBox.hidden = false;
    status.textContent = `Expires ${new Date(result.expiresAt).toLocaleTimeString()}. Enter this code in the UXR Device Bridge app.`;
  } catch (error) { status.textContent = error instanceof Error ? error.message : "Could not generate pairing code"; }
});
byId<HTMLButtonElement>("refresh-devices").addEventListener("click", () => void loadDevices());

async function loadDevices(): Promise<void> {
  list.replaceChildren();
  try {
    const result = await request<{ devices: Array<{ deviceId: string; name: string; platform: string; status: string; online: boolean; lastSeenAt?: string }> }>("/v1/device-bridge/devices");
    if (!result.devices.length) { list.textContent = "No paired devices yet."; return; }
    for (const device of result.devices) {
      const wrapper = document.createElement("div"); wrapper.className = "device-management";
      const row = document.createElement("div"); row.className = "device-row";
      const copy = document.createElement("div");
      const name = document.createElement("strong"); name.textContent = device.name;
      const meta = document.createElement("span"); meta.textContent = `${device.platform} · ${device.online ? "Online" : "Offline"} · ${device.deviceId}`;
      copy.append(name, meta);
      const actions = document.createElement("div"); actions.className = "device-actions";
      const manage = document.createElement("button"); manage.textContent = "Manage apps"; manage.disabled = device.status === "revoked";
      const revoke = document.createElement("button"); revoke.textContent = "Revoke"; revoke.disabled = device.status === "revoked";
      const appPanel = document.createElement("div"); appPanel.className = "device-app-panel"; appPanel.hidden = true;
      manage.addEventListener("click", async () => {
        appPanel.hidden = !appPanel.hidden;
        if (!appPanel.hidden) await loadDeviceApplications(device.deviceId, appPanel);
      });
      revoke.addEventListener("click", async () => {
        if (!confirm(`Revoke ${device.name}?`)) return;
        await request(`/v1/device-bridge/devices/${encodeURIComponent(device.deviceId)}/revoke`, { method: "POST", body: "{}" });
        await loadDevices();
      });
      actions.append(manage, revoke); row.append(copy, actions); wrapper.append(row, appPanel); list.append(wrapper);
    }
  } catch (error) { list.textContent = error instanceof Error ? error.message : "Could not load devices"; }
}
void loadDevices();


async function loadDeviceApplications(deviceId: string, panel: HTMLDivElement): Promise<void> {
  panel.replaceChildren();
  const loading = document.createElement("p"); loading.className = "muted"; loading.textContent = "Loading discovered applications…"; panel.append(loading);
  try {
    const result = await request<{ applications: Array<{ applicationId: string; name: string; publisher?: string; version?: string; authorization: string; source: string }> }>(`/v1/device-bridge/devices/${encodeURIComponent(deviceId)}/applications`);
    panel.replaceChildren();
    if (!result.applications.length) { panel.textContent = "No application inventory has been reported by this device."; return; }
    for (const app of result.applications) {
      const row = document.createElement("div"); row.className = "managed-app-row";
      const copy = document.createElement("div"); copy.className = "managed-app-copy";
      const name = document.createElement("strong"); name.textContent = app.name;
      const meta = document.createElement("span"); meta.textContent = [app.publisher, app.version, app.source].filter(Boolean).join(" · ");
      copy.append(name, meta);
      const state = document.createElement("span"); state.className = `authorization ${app.authorization}`; state.textContent = app.authorization;
      const approve = document.createElement("button"); approve.textContent = "Approve"; approve.disabled = app.authorization === "approved";
      const block = document.createElement("button"); block.textContent = "Block"; block.disabled = app.authorization === "blocked";
      const controls = document.createElement("div"); controls.className = "app-authorization-controls";
      const setAuthorization = async (authorization: "approved" | "blocked") => {
        await request(`/v1/device-bridge/devices/${encodeURIComponent(deviceId)}/applications/${encodeURIComponent(app.applicationId)}/authorization`, { method: "PUT", body: JSON.stringify({ authorization }) });
        await loadDeviceApplications(deviceId, panel);
      };
      approve.addEventListener("click", () => void setAuthorization("approved"));
      block.addEventListener("click", () => void setAuthorization("blocked"));
      controls.append(state, approve, block); row.append(copy, controls); panel.append(row);
    }
    const note = document.createElement("p"); note.className = "muted"; note.textContent = "Approval permits the paired agent to launch this installed application after the local PC owner confirms. It does not grant third-party software licences or access to application data."; panel.append(note);
  } catch (error) { panel.textContent = error instanceof Error ? error.message : "Could not load application inventory"; }
}
