const $ = (id) => document.getElementById(id);
const apiInput = $('api-origin');
const pairCodeInput = $('pair-code');
const deviceNameInput = $('device-name');
const pairCard = $('pair-card');
const deviceCard = $('device-card');
const connection = $('connection');
const pairStatus = $('pair-status');
const agentStatus = $('agent-status');
const sessionBox = $('session-box');
const windowList = $('window-list');
const startButton = $('start-session');
let credential = null;
let pendingCommand = null;
let activeSession = null;
let pollTimer = null;
let pollDelay = 2500;
let appLibrary = [];
let hostPlatform = { platform: 'unknown', platformName: 'computer' };
let captureSelectionReady = false;
let captureSelectionBusy = false;
let pollInFlight = false;
const removeInputStatusListener = window.uxrBridge.onInputStatus((status) => {
  if (activeSession && status?.available === false) setAgentStatus(status.reason || 'Remote input is unavailable; video may continue.');
});
const removeGamepadStatusListener = window.uxrBridge.onGamepadStatus((status) => {
  if (activeSession && status?.available === false) setAgentStatus(`Video and desktop input remain available. ${status.reason || 'Virtual controller unavailable.'}`);
});
const removeUpdateStatusListener = window.uxrBridge.onUpdatesStatus((status) => {
  const label = $('update-status');
  const download = $('download-update');
  const install = $('install-update');
  if (status.state === 'checking') label.textContent = 'Checking for a signed update…';
  else if (status.state === 'available') { label.textContent = `Version ${status.version} is available.`; download.hidden = false; }
  else if (status.state === 'downloading') label.textContent = `Downloading update: ${status.percent}%`;
  else if (status.state === 'downloaded') { label.textContent = `Version ${status.version} downloaded. Install when no session is active.`; download.hidden = true; install.hidden = false; }
  else if (status.state === 'current') label.textContent = 'This device is up to date.';
  else if (status.state === 'error') label.textContent = `Update error: ${status.message}`;
});

function setConnection(text, state = 'neutral') {
  connection.textContent = text;
  connection.dataset.state = state;
}
function setAgentStatus(text) { agentStatus.textContent = text; }
async function refreshMacPermissions() {
  if (hostPlatform.platform !== 'darwin') return;
  const label = $('mac-permissions-status');
  try {
    const permissions = await window.uxrBridge.getMacPermissions();
    const screenGranted = permissions.screenStatus === 'granted';
    const accessibilityGranted = permissions.accessibility === true;
    label.textContent = `Screen Recording: ${screenGranted ? 'granted' : 'not yet granted'} · Accessibility: ${accessibilityGranted ? 'granted' : 'not yet granted'}.`;
  } catch (error) {
    label.textContent = error.message || 'Could not read macOS permission status.';
  }
}
async function pairDevice() {
  $('pair-button').disabled = true;
  pairStatus.textContent = 'Pairing…';
  try {
    credential = await window.uxrBridge.pairDevice({
      apiOrigin: apiInput.value.trim(), pairingCode: pairCodeInput.value.trim(),
      deviceName: deviceNameInput.value.trim() || `${hostPlatform.platformName || 'Desktop'} device`
    });
    apiInput.value = credential.apiOrigin;
    pairCodeInput.value = '';
    showPaired(credential.deviceName);
    startPolling();
  } catch (error) {
    pairStatus.textContent = error.message || 'Pairing failed';
  } finally { $('pair-button').disabled = false; }
}

function showPaired(name = `This ${hostPlatform.platformName || 'desktop'} device`) {
  pairCard.hidden = true;
  deviceCard.hidden = false;
  $('device-label').textContent = name;
  setConnection('Paired', 'good');
  $('application-library').hidden = false;
  $('update-card').hidden = false;
  void window.uxrBridge.getVersion().then((version) => { $('version-label').textContent = `v${version}`; });
  setAgentStatus('Connected to UXR. Waiting for a session command.');
  void loadStartupSetting();
  void refreshApplicationLibrary();
}

async function initialize() {
  try {
    hostPlatform = await window.uxrBridge.getPlatform();
    if (hostPlatform.platform === 'darwin') {
      $('mac-permissions-card').hidden = false;
      await refreshMacPermissions();
    }
    credential = await window.uxrBridge.loadCredential();
    if (credential?.deviceId) {
      apiInput.value = credential.apiOrigin;
      showPaired(credential.deviceName);
      if (credential.savedSessionId) {
        try {
          const recovered = await window.uxrBridge.recoverSession(credential.savedSessionId);
          pendingCommand = { ...recovered, commandId: null, sessionId: recovered.sessionId || credential.savedSessionId, resource: recovered.resource || { name: 'Recovered session' } };
          $('resource-name').textContent = pendingCommand.resource.name;
          $('session-details').textContent = 'A previous session is recoverable. Select the application window again and explicitly resume capture.';
          sessionBox.hidden = false;
          $('launch-approved-row').hidden = !pendingCommand.launchApplicationId;
          await refreshWindows();
          setAgentStatus('Session recovered. For privacy, select the window and authorize capture again.');
        } catch (error) {
          await window.uxrBridge.markSessionInactive(credential.savedSessionId).catch(() => undefined);
          setAgentStatus(`Previous session could not be recovered: ${error.message || 'session expired'}.`);
        }
      }
      startPolling();
    }
  } catch (error) { pairStatus.textContent = error.message; }
}

function startPolling() {
  if (pollTimer) clearTimeout(pollTimer);
  pollDelay = 2500;
  void pollCommands();
}

async function pollCommands() {
  if (!credential || pollInFlight) return;
  pollInFlight = true;
  const hadActiveSession = Boolean(activeSession);
  let succeeded = false;
  try {
    const result = await window.uxrBridge.nextCommand();
    succeeded = true;
    pollDelay = 2500;
    // Continue command polling as a heartbeat while streaming, but never replace an active session.
    if (hadActiveSession || activeSession) return;
    if (result.command && result.command.commandId !== pendingCommand?.commandId) {
      pendingCommand = result.command;
      $('resource-name').textContent = result.command.resource.name;
      $('session-details').textContent = result.command.launchApplicationId
        ? 'An approved application was requested. You may launch it locally, then select its window.'
        : `Session ${result.command.sessionId.slice(0, 8)} · Select the application window to share.`;
      $('launch-approved-row').hidden = !result.command.launchApplicationId;
      sessionBox.hidden = false;
      await refreshWindows();
      setAgentStatus('A session is waiting. Choose the exact application window you authorize to share.');
    } else if (!result.command && !(pendingCommand && pendingCommand.commandId === null && pendingCommand.sessionId)) {
      pendingCommand = null;
      sessionBox.hidden = true;
      $('launch-approved-row').hidden = true;
      captureSelectionReady = false;
      startButton.disabled = true;
      setAgentStatus('Connected to UXR. Waiting for a session command.');
    }
  } catch (error) {
    setConnection('Connection issue', 'bad');
    setAgentStatus(error.message || 'Could not reach the control plane. Reconnecting…');
    pollDelay = Math.min(30_000, Math.round(pollDelay * 1.8));
  } finally {
    pollInFlight = false;
    if (credential) {
      const jitter = Math.floor(Math.random() * 400);
      pollTimer = setTimeout(() => void pollCommands(), pollDelay + jitter);
      if (succeeded) setConnection('Paired · heartbeat active', 'good');
    }
  }
}

async function refreshApplicationLibrary() {
  if (!credential) return;
  $('application-summary').textContent = `Scanning installed ${hostPlatform.platformName || 'desktop'} applications…`;
  $('refresh-apps').disabled = true;
  try {
    const result = await window.uxrBridge.refreshApplications();
    appLibrary = result.applications || [];
    $('application-summary').textContent = `${result.discovered} applications discovered · ${result.approved} approved · ${result.pending} awaiting organization approval.`;
    renderApplicationLibrary();
  } catch (error) {
    $('application-summary').textContent = error.message || 'Application inventory could not be synchronized.';
  } finally { $('refresh-apps').disabled = false; }
}

function renderApplicationLibrary() {
  const host = $('application-list');
  host.replaceChildren();
  for (const item of appLibrary.slice(0, 150)) {
    const row = document.createElement('div'); row.className = 'application-row';
    const copy = document.createElement('div'); copy.className = 'application-copy';
    const name = document.createElement('strong'); name.textContent = item.name;
    const meta = document.createElement('span'); meta.textContent = [item.publisher, item.version, item.source].filter(Boolean).join(' · ');
    copy.append(name, meta);
    const status = document.createElement('span'); status.className = `authorization ${item.authorization}`; status.textContent = item.authorization;
    row.append(copy, status); host.append(row);
  }
  if (!appLibrary.length) host.textContent = 'No applications discovered. Scan again after installing applications.';
}

async function loadStartupSetting() {
  try { $('start-at-login').checked = (await window.uxrBridge.getStartupSetting()).enabled === true; }
  catch (error) { setAgentStatus(error.message || 'Could not read startup setting.'); }
}

async function refreshWindows() {
  const current = windowList.value;
  const sources = await window.uxrBridge.listWindows();
  windowList.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = ''; placeholder.textContent = 'Choose an open window…';
  windowList.append(placeholder);
  for (const source of sources) {
    const option = document.createElement('option');
    option.value = source.id; option.textContent = source.name;
    windowList.append(option);
  }
  if (sources.some((source) => source.id === current)) {
    windowList.value = current;
    await prepareCaptureSelection();
  } else {
    captureSelectionReady = false;
    startButton.disabled = true;
  }
}

async function prepareCaptureSelection() {
  const sourceId = windowList.value;
  if (!sourceId || activeSession) { captureSelectionReady = false; return; }
  captureSelectionBusy = true;
  captureSelectionReady = false;
  startButton.disabled = true;
  try {
    const result = await window.uxrBridge.selectCapture(sourceId, $('capture-audio').checked);
    if (!result.selected) throw new Error('The selection changed while it was preparing. Select the application window again.');
    captureSelectionReady = true;
    setAgentStatus('Application window selected. Start streaming when ready.');
  } catch (error) {
    setAgentStatus(error.message || 'Could not select that application window. Refresh the window list.');
  } finally {
    captureSelectionBusy = false;
    startButton.disabled = !captureSelectionReady;
  }
}

function signalUrl(command) {
  const url = new URL(command.signalingPath, command.apiOrigin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('ticket', command.hostTicket);
  return url;
}

function attachInputChannel(channel) {
  if (channel.label !== 'uxr-input') { channel.close(); return; }
  channel.onmessage = (message) => {
    try {
      const input = JSON.parse(String(message.data));
      if (['desktop_key', 'pointer', 'wheel', 'gamepad'].includes(input.type)) void window.uxrBridge.forwardInput(input);
    } catch { /* Ignore malformed remote input. */ }
  };
  channel.onclose = () => { void window.uxrBridge.releaseInput(); setAgentStatus('Remote input channel closed; virtual controls released.'); };
}

async function recoverHostTransport(state) {
  if (state.recovering || state.stopped || activeSession !== state) return;
  state.recovering = true;
  setAgentStatus('Connection interrupted. Retaining the local capture and attempting to restore the session…');
  const delays = [1000, 2000, 4000, 8000, 15000, 30000];
  while (!state.stopped && activeSession === state) {
    let peer = null; let socket = null;
    try {
      const recovered = await window.uxrBridge.recoverSession(state.command.sessionId);
      const command = { ...state.command, ...recovered, commandId: null, resource: recovered.resource || state.command.resource };
      peer = new RTCPeerConnection({ iceServers: recovered.iceServers || state.command.iceServers || [] });
      for (const track of state.stream.getTracks()) peer.addTrack(track, state.stream);
      peer.onicecandidate = (event) => {
        if (event.candidate && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ice', candidate: event.candidate.toJSON() }));
      };
      peer.ondatachannel = (event) => attachInputChannel(event.channel);
      peer.onconnectionstatechange = () => {
        if (peer?.connectionState === 'connected') setAgentStatus(`Recovered stream: ${command.resource.name}.`);
        else if (['failed', 'disconnected'].includes(peer?.connectionState)) setAgentStatus(`Media recovery ${peer.connectionState}; retrying…`);
      };
      socket = new WebSocket(signalUrl(command));
      const newPeer = peer;
      socket.onopen = () => {
        if (state.stopped || activeSession !== state) { socket.close(); return; }
        const oldPeer = state.peer;
        state.peer = newPeer; state.socket = socket; state.command = command;
        oldPeer?.close();
        socket.send(JSON.stringify({ type: 'host-ready' }));
        setAgentStatus('Signaling restored. Negotiating the media path…');
      };
      let remoteDescriptionSet = false;
      const pendingIce = [];
      socket.onmessage = async (event) => {
        try {
          const message = JSON.parse(String(event.data));
          if (message.type === 'offer' && message.description) {
            await newPeer.setRemoteDescription(message.description);
            remoteDescriptionSet = true;
            while (pendingIce.length) await newPeer.addIceCandidate(pendingIce.shift()).catch(() => undefined);
            const answer = await newPeer.createAnswer();
            await newPeer.setLocalDescription(answer);
            socket.send(JSON.stringify({ type: 'answer', description: newPeer.localDescription }));
          } else if (message.type === 'ice' && message.candidate) {
            if (!remoteDescriptionSet) pendingIce.push(message.candidate);
            else await newPeer.addIceCandidate(message.candidate).catch(() => undefined);
          } else if (message.type === 'session-ended') {
            void stopStreaming('Session ended by the organization or viewer.', false);
          }
        } catch (error) { setAgentStatus(`Recovery negotiation error: ${error.message || 'unknown error'}`); }
      };
      socket.onclose = () => {
        if (activeSession === state && !state.stopped && state.socket === socket) void recoverHostTransport(state);
      };
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out restoring signaling')), 15_000);
        socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
        socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not reconnect to signaling')); }, { once: true });
      });
      if (socket.readyState !== WebSocket.OPEN) throw new Error('Signaling closed during recovery setup.');
      state.recovering = false;
      state.recoveryAttempt = 0;
      return;
    } catch (error) {
      try { socket?.close(); } catch {}
      try { peer?.close(); } catch {}
      state.recoveryAttempt += 1;
      setAgentStatus(`Session recovery attempt ${state.recoveryAttempt} failed: ${error.message || 'network unavailable'}. Retrying…`);
      const delay = delays[Math.min(state.recoveryAttempt - 1, delays.length - 1)];
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  state.recovering = false;
}

async function startStreaming() {
  if (activeSession) { void stopStreaming('Stopped locally by the device owner.'); return; }
  if (!pendingCommand || !windowList.value || !captureSelectionReady) return;
  startButton.disabled = true;
  windowList.disabled = true;
  $('capture-audio').disabled = true;
  let partialStream = null;
  let partialPeer = null;
  let partialSocket = null;
  try {
    const sourceId = windowList.value;
    if (!captureSelectionReady || captureSelectionBusy) throw new Error('Wait for the selected application window to finish preparing, then try again.');
    const wantsAudio = $('capture-audio').checked;
    // Invoke getDisplayMedia synchronously in the click handler so Chromium sees
    // a live user gesture. The source itself was selected by the trusted main process.
    const captureRequest = navigator.mediaDevices.getDisplayMedia({
      audio: wantsAudio,
      video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 60 } }
    });
    const stream = await captureRequest;
    partialStream = stream;
    const inputResult = await window.uxrBridge.startInput(sourceId);
    const gamepadResult = await window.uxrBridge.startGamepad();
    if (!inputResult.available) setAgentStatus(`Video is available. Desktop keyboard/mouse input is unavailable. ${inputResult.reason}`);
    else if (!gamepadResult.available) setAgentStatus(`Desktop keyboard/mouse input is ready. ${gamepadResult.reason}`);
    for (const track of stream.getTracks()) track.addEventListener('ended', () => { if (activeSession) stopStreaming('Application capture was stopped.'); }, { once: true });

    const peer = new RTCPeerConnection({ iceServers: pendingCommand.iceServers || [] });
    partialPeer = peer;
    for (const track of stream.getTracks()) peer.addTrack(track, stream);
    const socket = new WebSocket(signalUrl(pendingCommand));
    partialSocket = socket;
    const state = { command: pendingCommand, stream, peer, socket, remoteDescriptionSet: false, pendingIce: [], stopped: false, recovering: false, recoveryAttempt: 0, expiryTimer: null };
    await window.uxrBridge.markSessionActive(state.command.sessionId);
    activeSession = state;
    const expiresAt = Date.parse(state.command.sessionExpiresAt || '');
    if (Number.isFinite(expiresAt)) {
      const remaining = expiresAt - Date.now();
      state.expiryTimer = setTimeout(() => void stopStreaming('The UXR session reached its configured expiry.'), Math.max(0, Math.min(remaining, 2_147_000_000)));
    }
    partialStream = null; partialPeer = null; partialSocket = null;
    peer.onicecandidate = (event) => {
      if (event.candidate && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ice', candidate: event.candidate.toJSON() }));
    };
    peer.ondatachannel = (event) => {
      if (event.channel.label !== 'uxr-input') { event.channel.close(); return; }
      event.channel.onmessage = (message) => {
        try {
          const input = JSON.parse(String(message.data));
          if (['desktop_key', 'pointer', 'wheel', 'gamepad'].includes(input.type)) void window.uxrBridge.forwardInput(input);
        } catch { /* Ignore malformed remote input. */ }
      };
      event.channel.onclose = () => { void window.uxrBridge.releaseInput(); setAgentStatus('Remote input channel closed; virtual controls released.'); };
    };
    peer.onconnectionstatechange = () => {
      const status = peer.connectionState;
      if (status === 'connected') setAgentStatus(`Streaming ${pendingCommand.resource.name}. Keep this application window in the foreground to allow remote input.`);
      else if (status === 'disconnected' || status === 'failed') setAgentStatus(`Media connection ${status}.`);
    };
    socket.onopen = async () => {
      try {
        if (state.command.commandId) await window.uxrBridge.acknowledgeCommand(state.command.commandId);
        socket.send(JSON.stringify({ type: 'host-ready' }));
        startButton.textContent = 'Stop streaming';
        setAgentStatus('Connected to UXR signaling. Waiting for the viewer to negotiate media…');
      } catch (error) { stopStreaming(`Could not acknowledge session command: ${error.message}`); }
    };
    socket.onmessage = async (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === 'offer' && message.description) {
        await peer.setRemoteDescription(message.description);
        state.remoteDescriptionSet = true;
        while (state.pendingIce.length) await peer.addIceCandidate(state.pendingIce.shift()).catch(() => undefined);
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        socket.send(JSON.stringify({ type: 'answer', description: peer.localDescription }));
      } else if (message.type === 'ice' && message.candidate) {
        if (!state.remoteDescriptionSet) state.pendingIce.push(message.candidate);
        else await peer.addIceCandidate(message.candidate).catch(() => undefined);
      } else if (message.type === 'session-ended') void stopStreaming('Session ended by the organization or viewer.', false);
      else if (message.type === 'peer-disconnected') setAgentStatus('Viewer disconnected. Waiting for reconnection or session expiry.');
    };
    socket.onerror = () => setAgentStatus('Signaling connection error.');
    socket.onclose = () => { if (activeSession === state && !state.stopped && state.socket === socket) void recoverHostTransport(state); };
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out connecting to UXR signaling')), 15000);
      socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not connect to UXR signaling')); }, { once: true });
    });
  } catch (error) {
    try { partialSocket?.close(); } catch {}
    try { partialPeer?.close(); } catch {}
    for (const track of partialStream?.getTracks() ?? []) track.stop();
    await stopStreaming(error.message || 'Could not start the desktop streaming session.');
  } finally {
    if (!activeSession) { windowList.disabled = false; $('capture-audio').disabled = false; }
    startButton.disabled = !activeSession && !captureSelectionReady;
  }
}

async function stopStreaming(reason, notifyServer = true) {
  const state = activeSession;
  activeSession = null;
  const sessionId = state?.command.sessionId ?? pendingCommand?.sessionId;
  if (sessionId && notifyServer && credential) {
    try {
      await window.uxrBridge.stopSession(sessionId);
    } catch (error) {
      setAgentStatus(`Stopping locally. The control plane could not confirm termination: ${error.message || 'connection unavailable'}`);
    }
  } else if (sessionId) {
    void window.uxrBridge.markSessionInactive(sessionId);
  }
  if (state) {
    state.stopped = true;
    if (state.expiryTimer) clearTimeout(state.expiryTimer);
    try { state.socket.close(); } catch {}
    try { state.peer.close(); } catch {}
    for (const track of state.stream.getTracks()) track.stop();
  }
  void window.uxrBridge.stopInput();
  pendingCommand = null;
  startButton.textContent = 'Start streaming selected window';
  sessionBox.hidden = true;
  captureSelectionReady = false;
  windowList.disabled = false;
  $('capture-audio').disabled = false;
  setAgentStatus(reason || 'Session stopped.');
}

$('pair-button').addEventListener('click', () => void pairDevice());
$('mac-screen-settings').addEventListener('click', async () => {
  try { await window.uxrBridge.openMacPrivacySettings('screen'); }
  catch (error) { setAgentStatus(error.message || 'Could not open Screen Recording settings.'); }
});
$('mac-accessibility-request').addEventListener('click', async () => {
  try {
    await window.uxrBridge.requestMacAccessibility();
    await refreshMacPermissions();
    setAgentStatus('Accessibility permission request sent. Enable UXR Device Bridge in System Settings if prompted, then restart UXR.');
  } catch (error) { setAgentStatus(error.message || 'Could not request Accessibility permission.'); }
});
$('mac-accessibility-settings').addEventListener('click', async () => {
  try { await window.uxrBridge.openMacPrivacySettings('accessibility'); }
  catch (error) { setAgentStatus(error.message || 'Could not open Accessibility settings.'); }
});
$('mac-screen-settings').hidden = hostPlatform.platform !== 'darwin';
$('mac-accessibility-request').hidden = hostPlatform.platform !== 'darwin';
$('mac-accessibility-settings').hidden = hostPlatform.platform !== 'darwin';
$('refresh-apps').addEventListener('click', () => void refreshApplicationLibrary());
$('start-at-login').addEventListener('change', async () => { try { const result = await window.uxrBridge.setStartupSetting($('start-at-login').checked); $('start-at-login').checked = result.enabled; } catch (error) { setAgentStatus(error.message || 'Could not save startup setting.'); } });
$('check-updates').addEventListener('click', async () => { const result = await window.uxrBridge.checkForUpdates(); if (result.error || result.message) $('update-status').textContent = result.error || result.message; });
$('download-update').addEventListener('click', async () => { try { await window.uxrBridge.downloadUpdate(); $('update-status').textContent = 'Downloading update…'; } catch (error) { $('update-status').textContent = error.message; } });
$('install-update').addEventListener('click', async () => { try { await window.uxrBridge.installUpdate(); } catch (error) { $('update-status').textContent = error.message; } });
$('launch-approved-app').addEventListener('click', async () => { if (!pendingCommand?.launchApplicationId) return; try { const result = await window.uxrBridge.launchApplication(pendingCommand.launchApplicationId); $('session-details').textContent = `${result.application.name} launched locally. Select its application window below.`; await new Promise((resolve) => setTimeout(resolve, 1500)); await refreshWindows(); const app = appLibrary.find((item) => item.applicationId === pendingCommand.launchApplicationId); if (app) { const option = [...windowList.options].find((item) => item.textContent.toLowerCase().includes(app.name.toLowerCase())); if (option) { windowList.value = option.value; await prepareCaptureSelection(); } } } catch (error) { setAgentStatus(error.message || 'The approved application could not be launched.'); } });
$('refresh-windows').addEventListener('click', () => void refreshWindows());
windowList.addEventListener('change', () => void prepareCaptureSelection());
$('capture-audio').addEventListener('change', () => void prepareCaptureSelection());
startButton.addEventListener('click', () => void startStreaming());
$('unpair-button').addEventListener('click', async () => {
  if (!confirm('Unpair this computer and revoke its server-side device credential? Active sessions will be terminated.')) return;
  await stopStreaming('Device unpaired.');
  try {
    await window.uxrBridge.unpairDevice();
    if (pollTimer) clearTimeout(pollTimer);
    credential = null; pendingCommand = null;
    pairCard.hidden = false; deviceCard.hidden = true;
    setConnection('Not paired'); pairStatus.textContent = 'This computer has been revoked and unpaired.';
  } catch (error) {
    setAgentStatus(`The stream is stopped locally, but server-side revocation failed: ${error.message || 'connection unavailable'}. Revoke this device from the organization dashboard when online.`);
  }
});
window.addEventListener('beforeunload', () => { removeInputStatusListener(); removeGamepadStatusListener(); removeUpdateStatusListener(); });
void initialize();
