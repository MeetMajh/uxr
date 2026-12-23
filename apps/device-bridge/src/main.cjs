const { app, BrowserWindow, ipcMain, desktopCapturer, safeStorage, session, Tray, Menu, nativeImage, Notification, systemPreferences, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { autoUpdater } = require('electron-updater');

let mainWindow;
let tray = null;
let isQuitting = false;
let localApplicationCatalog = new Map();
let selectedWindowHandle = null;
let selectedCaptureSource = null;
let captureAudioRequested = false;
let captureSelectionRevision = 0;
let inputProcess = null;
let inputHelperAvailable = false;
let gamepadProcess = null;
let gamepadHelperAvailable = false;
let deviceCredential = null;
let activeSessionId = null;
let quitAfterSessionStop = false;
const credentialFile = () => path.join(app.getPath('userData'), 'device-credential.bin');
const sessionStateFile = () => path.join(app.getPath('userData'), 'active-session.bin');

function normalizeApiOrigin(value) {
  const url = new URL(String(value ?? '').trim());
  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHost)) throw new Error('The API must use HTTPS. HTTP is allowed only for localhost development.');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Enter an API origin only, without a path, query, or credentials.');
  return url.origin;
}

async function deviceApiRequest(apiPath, init = {}) {
  if (!deviceCredential) throw new Error('This computer is not paired.');
  const response = await fetch(`${deviceCredential.apiOrigin}${apiPath}`, {
    ...init,
    signal: init.signal || AbortSignal.timeout(7000),
    headers: { 'Content-Type': 'application/json', 'x-uxr-device-token': deviceCredential.deviceToken, ...(init.headers || {}) }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Control plane request failed (${response.status})`);
  return body;
}

function publicDeviceCredential() {
  if (!deviceCredential) return null;
  return { apiOrigin: deviceCredential.apiOrigin, deviceId: deviceCredential.deviceId, deviceName: deviceCredential.deviceName, savedSessionId: activeSessionId };
}

async function persistActiveSession() {
  const file = sessionStateFile();
  if (!activeSessionId) { try { fs.unlinkSync(file); } catch {} return; }
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted session-state storage is unavailable.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify({ sessionId: activeSessionId, savedAt: new Date().toISOString() }));
  fs.writeFileSync(file, encrypted, { mode: 0o600 });
}

async function restoreActiveSession() {
  const file = sessionStateFile();
  if (!fs.existsSync(file) || !await safeStorage.isAsyncEncryptionAvailable()) return null;
  try {
    const decrypted = await safeStorage.decryptStringAsync(fs.readFileSync(file));
    const saved = JSON.parse(decrypted.result);
    if (typeof saved.sessionId !== 'string' || saved.sessionId.length > 100) return null;
    if (decrypted.shouldReEncrypt) fs.writeFileSync(file, await safeStorage.encryptStringAsync(decrypted.result), { mode: 0o600 });
    return saved.sessionId;
  } catch { return null; }
}

function nativeHandleFromSourceId(sourceId) {
  // Electron source IDs are window:<native-window-id>:<index>. The native ID is
  // interpreted by the OS adapter: HWND on Windows, CGWindowID on macOS.
  const match = /^window:(\d+):/.exec(String(sourceId));
  if (!match) return null;
  const handle = Number(match[1]);
  return Number.isSafeInteger(handle) && handle > 0 ? handle : null;
}

function platformName() {
  return process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : process.platform;
}

function helperPath() {
  if (process.platform === 'darwin') {
    const packaged = path.join(process.resourcesPath, 'UxrMacHelper.app', 'Contents', 'MacOS', 'UxrMacHelper');
    const development = path.join(__dirname, '..', 'native', 'mac', 'publish', 'UxrMacHelper.app', 'Contents', 'MacOS', 'UxrMacHelper');
    if (app.isPackaged && fs.existsSync(packaged)) return packaged;
    if (fs.existsSync(development)) return development;
    return null;
  }
  const packaged = path.join(process.resourcesPath, 'uxr-input.exe');
  const development = path.join(__dirname, '..', 'native', 'publish', 'UxrInput.exe');
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  if (fs.existsSync(development)) return development;
  return null;
}

function runHelperJson(args, timeoutMs = 15000) {
  const executable = helperPath();
  if (!executable) return Promise.reject(new Error(`${platformName()} native helper has not been built.`));
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${platformName()} application discovery timed out.`)); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += String(chunk); if (stdout.length > 2_500_000) { child.kill(); } });
    child.stderr.on('data', (chunk) => { stderr += String(chunk).slice(0, 2000); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr || `${platformName()} helper exited with code ${code}`));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error(`${platformName()} application discovery returned invalid JSON.`)); }
    });
  });
}

function runMacHelper(args, timeoutMs = 15000) {
  if (process.platform !== 'darwin') return Promise.reject(new Error('The macOS helper is available only on macOS.'));
  const executable = helperPath();
  if (!executable) return Promise.reject(new Error('Build the macOS helper with scripts/build-mac-device-bridge.sh first.'));
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('macOS helper operation timed out.')); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += String(chunk); if (stdout.length > 2_500_000) child.kill(); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk).slice(0, 2000); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr.trim() || `macOS helper exited with code ${code}`));
      resolve(stdout.trim());
    });
  });
}

function publicApplication(item, authorization = 'pending') {
  return { applicationId: item.applicationId, name: item.name, publisher: item.publisher || '', version: item.version || '', source: item.source, launchKind: item.launchKind, authorization };
}

async function refreshApplicationLibrary() {
  if (!deviceCredential) throw new Error('Pair this computer before syncing its application library.');
  const discovered = await runHelperJson(['--inventory']);
  if (!Array.isArray(discovered) || discovered.length > 500) throw new Error(`${platformName()} application inventory is invalid.`);
  localApplicationCatalog = new Map();
  const publicItems = [];
  for (const raw of discovered) {
    if (!raw || !/^(winapp|macapp)_[a-f0-9]{24}$/.test(raw.applicationId || '') || typeof raw.name !== 'string' || raw.name.length > 120) continue;
    const launchKind = ['appsfolder', 'executable', 'appbundle'].includes(raw.launchKind) ? raw.launchKind : null;
    if (!launchKind || typeof raw.launchTarget !== 'string' || raw.launchTarget.length > 2048) continue;
    if (launchKind === 'executable' && (!path.isAbsolute(raw.launchTarget) || path.extname(raw.launchTarget).toLowerCase() !== '.exe')) continue;
    if (launchKind === 'appsfolder' && !/^[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/.test(raw.launchTarget)) continue;
    if (launchKind === 'appbundle' && (process.platform !== 'darwin' || !path.isAbsolute(raw.launchTarget) || !raw.launchTarget.endsWith('.app'))) continue;
    localApplicationCatalog.set(raw.applicationId, {
      applicationId: raw.applicationId, name: raw.name.slice(0, 120), publisher: String(raw.publisher || '').slice(0, 160),
      version: String(raw.version || '').slice(0, 60), source: ['start-menu', 'windows-apps-folder', 'registry', 'applications-directory', 'system-applications'].includes(raw.source) ? raw.source : 'other', launchKind,
      launchTarget: raw.launchTarget, bundleIdentifier: typeof raw.bundleIdentifier === 'string' ? raw.bundleIdentifier : '', workingDirectory: typeof raw.workingDirectory === 'string' ? raw.workingDirectory : ''
    });
    publicItems.push(publicApplication(raw));
  }
  await deviceApiRequest('/v1/device-bridge/inventory', { method: 'POST', body: JSON.stringify({ applications: publicItems }) });
  const authorization = await deviceApiRequest('/v1/device-bridge/applications/authorized', { method: 'GET' });
  const approved = new Set((authorization.applications || []).map((item) => item.applicationId));
  const items = [...localApplicationCatalog.values()].map((item) => publicApplication(item, approved.has(item.applicationId) ? 'approved' : 'pending'));
  return { applications: items, discovered: items.length, approved: approved.size, pending: items.filter((item) => item.authorization === 'pending').length };
}

async function launchApprovedApplication(applicationId) {
  if (typeof applicationId !== 'string' || !/^(winapp|macapp)_[a-f0-9]{24}$/.test(applicationId)) throw new Error('Invalid application reference.');
  const authorized = await deviceApiRequest('/v1/device-bridge/applications/authorized', { method: 'GET' });
  if (!(authorized.applications || []).some((item) => item.applicationId === applicationId)) throw new Error('This application is not approved for this UXR device.');
  let item = localApplicationCatalog.get(applicationId);
  if (!item) {
    await refreshApplicationLibrary();
    item = localApplicationCatalog.get(applicationId);
  }
  if (!item) throw new Error('The approved application is no longer installed on this PC. Refresh the application library.');
  if (process.platform === 'darwin' && item.launchKind === 'appbundle') {
    if (!item.launchTarget.startsWith('/Applications/') && !item.launchTarget.startsWith('/System/Applications/') && !item.launchTarget.startsWith(path.join(app.getPath('home'), 'Applications') + path.sep)) {
      throw new Error('Application bundle is outside the permitted macOS application directories.');
    }
    await runMacHelper(['--launch', applicationId], 25_000);
  } else if (process.platform === 'win32' && item.launchKind === 'executable') {
    const target = path.resolve(item.launchTarget);
    const blocked = new Set(['cmd.exe','powershell.exe','pwsh.exe','wscript.exe','cscript.exe','mshta.exe','rundll32.exe','regsvr32.exe','reg.exe','schtasks.exe','sc.exe','wmic.exe','explorer.exe','conhost.exe']);
    if (!fs.existsSync(target) || path.extname(target).toLowerCase() !== '.exe' || blocked.has(path.basename(target).toLowerCase())) throw new Error('The application launch target is missing or not permitted.');
    const cwd = item.workingDirectory && fs.existsSync(item.workingDirectory) ? item.workingDirectory : path.dirname(target);
    const child = spawn(target, [], { cwd, detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.on('error', (error) => console.warn('[UXR app launch]', error.message));
    child.unref();
  } else if (process.platform === 'win32' && item.launchKind === 'appsfolder') {
    if (!/^[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/.test(item.launchTarget)) throw new Error('Packaged application identity is invalid.');
    const child = spawn(path.join(process.env.WINDIR || 'C:\\Windows', 'explorer.exe'), [`shell:AppsFolder\\${item.launchTarget}`], { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
    child.on('error', (error) => console.warn('[UXR packaged app launch]', error.message));
    child.unref();
  } else {
    throw new Error('This application launch method is not supported on this operating system.');
  }
  return { launched: true, application: { applicationId: item.applicationId, name: item.name } };
}

function showMainWindow() {
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect x="3" y="3" width="58" height="58" rx="16" fill="#3567c7"/><path d="M17 20h30v7H29v6h15v7H29v8h-8V27h-4z" fill="#fff"/></svg>`;
  tray = new Tray(nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`));
  tray.setToolTip('UXR Device Bridge');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open UXR Device Bridge', click: showMainWindow },
    { type: 'separator' },
    { label: 'Refresh application library', click: () => refreshApplicationLibrary().catch((error) => console.warn('[UXR inventory]', error.message)) },
    { label: 'Check for updates', click: () => checkForUpdates() },
    { type: 'separator' },
    { label: 'Quit UXR Device Bridge', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', showMainWindow);
}

async function checkForUpdates() {
  if (!app.isPackaged) return { enabled: false, message: 'Updates are available only in packaged builds.' };
  try {
    const result = await autoUpdater.checkForUpdates();
    return { enabled: true, updateAvailable: Boolean(result?.updateInfo && result.updateInfo.version !== app.getVersion()), version: result?.updateInfo?.version };
  } catch (error) {
    return { enabled: true, error: error.message || 'Update check failed.' };
  }
}

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.allowDowngrade = false;
autoUpdater.on('checking-for-update', () => mainWindow?.webContents.send('updates:status', { state: 'checking' }));
autoUpdater.on('update-available', (info) => { mainWindow?.webContents.send('updates:status', { state: 'available', version: info.version }); if (Notification.isSupported()) new Notification({ title: 'UXR update available', body: `Version ${info.version} is ready to download.` }).show(); });
autoUpdater.on('update-not-available', () => mainWindow?.webContents.send('updates:status', { state: 'current' }));
autoUpdater.on('download-progress', (progress) => mainWindow?.webContents.send('updates:status', { state: 'downloading', percent: Math.round(progress.percent) }));
autoUpdater.on('update-downloaded', (info) => mainWindow?.webContents.send('updates:status', { state: 'downloaded', version: info.version }));
autoUpdater.on('error', (error) => mainWindow?.webContents.send('updates:status', { state: 'error', message: error.message }));

function gamepadHelperPath() {
  // This release has no macOS virtual-HID provider. Do not accidentally load
  // a stale helper from a prior experimental build. The browser Gamepad API
  // transport remains available, but Mac emulation reports unavailable.
  if (process.platform === 'darwin') return null;
  const packaged = path.join(process.resourcesPath, 'uxr-gamepad.exe');
  const development = path.join(__dirname, '..', 'native', 'gamepad-publish', 'UxrGamepad.exe');
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  if (fs.existsSync(development)) return development;
  return null;
}

function stopGamepadHelper() {
  const previous = gamepadProcess;
  gamepadProcess = null;
  gamepadHelperAvailable = false;
  if (previous && previous.exitCode === null && previous.signalCode === null) {
    try { previous.stdin.end('{"type":"release"}\n'); } catch { }
    const forceStop = setTimeout(() => { if (previous.exitCode === null && previous.signalCode === null) previous.kill(); }, 1200);
    forceStop.unref();
  }
}

function startGamepadHelper() {
  stopGamepadHelper();
  const executable = gamepadHelperPath();
  if (!executable) {
    const reason = process.platform === 'darwin'
      ? 'A macOS virtual-controller provider is not included in this release. Keyboard/mouse input remains available.'
      : 'The Windows virtual gamepad helper is not built or its separate driver is unavailable. Keyboard/mouse input remains available.';
    return Promise.resolve({ available: false, reason });
  }
  const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  gamepadProcess = child;
  return new Promise((resolve) => {
    let settled = false;
    let outputBuffer = '';
    const finish = (result) => { if (settled) return; settled = true; clearTimeout(readyTimeout); resolve(result); };
    const readyTimeout = setTimeout(() => { if (gamepadProcess === child) gamepadProcess = null; child.kill(); finish({ available: false, reason: 'Virtual gamepad driver initialization timed out.' }); }, 7000);
    child.stdout.on('data', (chunk) => {
      outputBuffer += String(chunk);
      if (outputBuffer.includes('UXR_GAMEPAD_READY')) { gamepadHelperAvailable = true; finish({ available: true, profile: 'xbox-compatible' }); }
    });
    child.stderr.on('data', (chunk) => {
      const text = String(chunk).slice(0, 1000);
      console.warn('[UXR gamepad]', text);
      if (text.includes('UXR_GAMEPAD_ERROR')) finish({ available: false, reason: text.replace('UXR_GAMEPAD_ERROR', '').trim() || 'Virtual HID driver unavailable.' });
    });
    child.on('exit', (code) => {
      if (gamepadProcess === child) { gamepadProcess = null; gamepadHelperAvailable = false; mainWindow?.webContents.send('gamepad:status', { available: false, reason: 'Virtual gamepad helper exited.' }); }
      finish({ available: false, reason: `Virtual gamepad helper exited (code ${code ?? 'unknown'}).` });
    });
    child.on('error', (error) => { if (gamepadProcess === child) gamepadProcess = null; finish({ available: false, reason: error.message }); });
  });
}

function releaseRemoteInput() {
  const releaseMessage = '{"type":"release"}\n';
  try { if (inputProcess && inputProcess.exitCode === null && inputProcess.stdin.writable) inputProcess.stdin.write(releaseMessage); } catch { }
  try { if (gamepadProcess && gamepadProcess.exitCode === null && gamepadProcess.stdin.writable) gamepadProcess.stdin.write(releaseMessage); } catch { }
}

function stopInputHelper(clearCaptureSelection = false) {
  releaseRemoteInput();
  stopGamepadHelper();
  const previous = inputProcess;
  inputProcess = null;
  inputHelperAvailable = false;
  selectedWindowHandle = null;
  if (previous && previous.exitCode === null && previous.signalCode === null) {
    try {
      previous.stdin.end('{"type":"release"}\n');
      const forceStop = setTimeout(() => { if (previous.exitCode === null && previous.signalCode === null) previous.kill(); }, 1000);
      forceStop.unref();
    } catch { previous.kill(); }
  }
  if (clearCaptureSelection) { selectedCaptureSource = null; captureAudioRequested = false; }
}

function startInputHelper(sourceId) {
  stopInputHelper();
  selectedWindowHandle = nativeHandleFromSourceId(sourceId);
  const executable = helperPath();
  if (!executable || !selectedWindowHandle) {
    return Promise.resolve({ available: false, reason: 'Native input helper is not built or this window handle cannot be safely identified. Video can still stream.' });
  }
  const helperArgs = process.platform === 'darwin' ? ['--input', '--window-id', String(selectedWindowHandle)] : ['--hwnd', String(selectedWindowHandle)];
  const child = spawn(executable, helperArgs, { windowsHide: process.platform === 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
  inputProcess = child;
  inputHelperAvailable = false;
  return new Promise((resolve) => {
    let settled = false;
    let stdoutBuffer = '';
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimeout);
      resolve(result);
    };
    const readyTimeout = setTimeout(() => {
      if (inputProcess === child) { inputProcess = null; inputHelperAvailable = false; }
      child.kill();
      finish({ available: false, reason: 'Native input helper did not validate the selected window in time. Video can still stream.' });
    }, 3000);
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += String(chunk);
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';
      if (lines.includes('UXR_INPUT_READY')) {
        inputHelperAvailable = true;
        finish({ available: true });
      }
    });
    child.on('exit', (code) => {
      if (inputProcess === child) {
        inputProcess = null;
        inputHelperAvailable = false;
        mainWindow?.webContents.send('input:status', { available: false, reason: 'The selected application window closed or the native input helper exited.' });
      }
      finish({ available: false, reason: `Native input helper exited before becoming ready (code ${code ?? 'unknown'}). Video can still stream.` });
    });
    child.on('error', (error) => {
      if (inputProcess === child) { inputProcess = null; inputHelperAvailable = false; }
      console.warn('[UXR input helper] Could not start native input process:', error.message);
      finish({ available: false, reason: 'Could not start the native input helper. Video can still stream.' });
    });
    child.stderr.on('data', (chunk) => console.warn('[UXR input helper]', String(chunk).slice(0, 500)));
  });
}

let inputRateWindow = 0;
let inputRateCount = 0;
function validateInputEnvelope(value) {
  if (!value || typeof value !== 'object' || JSON.stringify(value).length > 4096) return null;
  const now = Date.now();
  if (now - inputRateWindow >= 1000) { inputRateWindow = now; inputRateCount = 0; }
  if (++inputRateCount > 240) return null;
  if (value.version !== 1 || typeof value.type !== 'string') return null;
  if (value.type === 'desktop_key' && typeof value.code === 'string' && value.code.length <= 32 && typeof value.pressed === 'boolean') {
    return { type: 'desktop_key', code: value.code, pressed: value.pressed, shift: value.shift === true, ctrl: value.ctrl === true, meta: value.meta === true, sentAt: now };
  }
  if (value.type === 'pointer' && Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isInteger(value.buttons)) {
    return { type: 'pointer', x: Math.max(0, Math.min(1, value.x)), y: Math.max(0, Math.min(1, value.y)), buttons: Math.max(0, Math.min(7, value.buttons)), sentAt: now };
  }
  if (value.type === 'wheel' && Number.isFinite(value.deltaX) && Number.isFinite(value.deltaY) && Number.isFinite(value.x) && Number.isFinite(value.y)) {
    return { type: 'wheel', deltaX: Math.max(-1200, Math.min(1200, value.deltaX)), deltaY: Math.max(-1200, Math.min(1200, value.deltaY)), x: Math.max(0, Math.min(1, value.x)), y: Math.max(0, Math.min(1, value.y)), sentAt: now };
  }
  if (value.type === 'gamepad' && Array.isArray(value.axes) && value.axes.length <= 8 && Array.isArray(value.buttons) && value.buttons.length <= 24 && value.axes.every((n) => Number.isFinite(n)) && value.buttons.every((n) => Number.isFinite(n))) {
    return { type: 'gamepad', axes: value.axes.map((n) => Math.max(-1, Math.min(1, n))), buttons: value.buttons.map((n) => Math.max(0, Math.min(1, n))), sentAt: now };
  }
  return null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 980, height: 760, minWidth: 760, minHeight: 620,
    backgroundColor: '#09111f', title: 'UXR Device Bridge',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('close', (event) => {
    if (!isQuitting) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { stopInputHelper(true); mainWindow = null; });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();
app.on('second-instance', showMainWindow);

app.whenReady().then(() => {
  // This application only asks for media permissions from its own trusted UI.
  app.on('web-contents-created', (_event, contents) => {
    contents.session.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'media'));
  });
  // The selected DesktopCapturerSource is chosen in the trusted main process.
  // Renderer code cannot substitute another source ID in getDisplayMedia().
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    if (!selectedCaptureSource) { callback(null); return; }
    callback({ video: selectedCaptureSource, ...(captureAudioRequested ? { audio: 'loopback' } : {}) });
  });
  app.setName('UXR Device Bridge');
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:platform', () => ({ platform: process.platform, platformName: platformName() }));
  ipcMain.handle('mac:permissions', async () => {
    if (process.platform !== 'darwin') return { supported: false };
    let native = { accessibility: false };
    try { native = JSON.parse(await runMacHelper(['--permissions'], 5000)); } catch { /* helper may not be built yet */ }
    const screenStatus = systemPreferences.getMediaAccessStatus('screen');
    return {
      supported: true,
      // Screen consent belongs to the Electron capture process. Do not infer
      // it from the separate native helper's CGPreflight result.
      screenStatus,
      screenCapture: screenStatus === 'granted',
      accessibility: native.accessibility === true
    };
  });
  ipcMain.handle('mac:request-accessibility', async () => {
    if (process.platform !== 'darwin') throw new Error('This permission is available only on macOS.');
    return JSON.parse(await runMacHelper(['--request-accessibility'], 10_000));
  });
  ipcMain.handle('mac:open-privacy-settings', async (_event, kind) => {
    if (process.platform !== 'darwin') throw new Error('This setting is available only on macOS.');
    const urls = {
      screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
    };
    if (!Object.hasOwn(urls, kind)) throw new Error('Unknown macOS privacy setting.');
    await shell.openExternal(urls[kind]);
    return true;
  });
  ipcMain.handle('credential:load', async () => {
    const file = credentialFile();
    if (!deviceCredential && fs.existsSync(file) && await safeStorage.isAsyncEncryptionAvailable()) {
      try {
        const decrypted = await safeStorage.decryptStringAsync(fs.readFileSync(file));
        const saved = JSON.parse(decrypted.result);
        const apiOrigin = normalizeApiOrigin(saved.apiOrigin);
        if (typeof saved.deviceId === 'string' && typeof saved.deviceToken === 'string' && saved.deviceToken.length >= 40) {
          deviceCredential = { apiOrigin, deviceId: saved.deviceId, deviceName: String(saved.deviceName || `This ${platformName()} computer`).slice(0, 100), deviceToken: saved.deviceToken };
          if (decrypted.shouldReEncrypt) {
            const reEncrypted = await safeStorage.encryptStringAsync(decrypted.result);
            fs.writeFileSync(file, reEncrypted, { mode: 0o600 });
          }
        }
      } catch { deviceCredential = null; }
    }
    if (deviceCredential) activeSessionId = await restoreActiveSession();
    return publicDeviceCredential();
  });
  ipcMain.handle('device:pair', async (_event, value) => {
    const apiOrigin = normalizeApiOrigin(value?.apiOrigin);
    const pairingCode = String(value?.pairingCode ?? '').trim();
    const defaultDeviceName = `${platformName()} device`;
    const deviceName = String(value?.deviceName ?? defaultDeviceName).trim().slice(0, 100) || defaultDeviceName;
    if (!/^[A-Fa-f0-9-]{12,20}$/.test(pairingCode)) throw new Error('Enter the 12-character pairing code.');
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error(`${platformName()} secure credential storage is unavailable. Pairing cannot continue safely.`);
    const response = await fetch(`${apiOrigin}/v1/device-bridge/pair`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode, deviceName, devicePlatform: process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'other' }), signal: AbortSignal.timeout(7000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Pairing failed (${response.status})`);
    if (typeof body.deviceToken !== 'string' || body.deviceToken.length < 40 || typeof body.device?.deviceId !== 'string') throw new Error('The control plane returned an invalid device credential.');
    const pairedCredential = { apiOrigin, deviceId: body.device.deviceId, deviceName: String(body.device.name || deviceName), deviceToken: body.deviceToken };
    try {
      fs.mkdirSync(path.dirname(credentialFile()), { recursive: true });
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(pairedCredential));
      fs.writeFileSync(credentialFile(), encrypted, { mode: 0o600 });
    } catch (error) {
      // Pairing codes are single-use. If the credential cannot be persisted safely,
      // immediately revoke the just-created device rather than leaving a ghost device.
      await fetch(`${apiOrigin}/v1/device-bridge/unpair`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-uxr-device-token': pairedCredential.deviceToken },
        body: '{}', signal: AbortSignal.timeout(4000)
      }).catch(() => undefined);
      throw new Error(`The device was paired but its encrypted credential could not be saved; the bridge attempted to revoke it. ${error.message}`);
    }
    deviceCredential = pairedCredential;
    return publicDeviceCredential();
  });
  ipcMain.handle('device:next', () => deviceApiRequest('/v1/device-bridge/commands/next', { method: 'POST', body: '{}' }));
  ipcMain.handle('device:ack', (_event, commandId) => {
    if (typeof commandId !== 'string' || commandId.length > 100) throw new Error('Invalid command ID.');
    return deviceApiRequest(`/v1/device-bridge/commands/${encodeURIComponent(commandId)}/ack`, { method: 'POST', body: '{}' });
  });
  ipcMain.handle('device:session-active', async (_event, sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length > 100) throw new Error('Invalid session ID.');
    activeSessionId = sessionId;
    await persistActiveSession();
    return true;
  });
  ipcMain.handle('device:session-inactive', async (_event, sessionId) => {
    if (activeSessionId === sessionId) { activeSessionId = null; await persistActiveSession(); }
    return true;
  });
  ipcMain.handle('device:stop-session', async (_event, sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length > 100) throw new Error('Invalid session ID.');
    const result = await deviceApiRequest(`/v1/device-bridge/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST', body: '{}' });
    if (activeSessionId === sessionId) { activeSessionId = null; await persistActiveSession(); }
    return result;
  });
  ipcMain.handle('device:unpair', async () => {
    await deviceApiRequest('/v1/device-bridge/unpair', { method: 'POST', body: '{}' });
    activeSessionId = null;
    await persistActiveSession();
    try { fs.unlinkSync(credentialFile()); } catch {}
    deviceCredential = null;
    stopInputHelper(true);
    return true;
  });
  ipcMain.handle('credential:clear', () => {
    try { fs.unlinkSync(credentialFile()); } catch {}
    deviceCredential = null;
    stopInputHelper(true);
    return true;
  });
  ipcMain.handle('windows:list', async () => {
    if (process.platform === 'darwin') {
      const access = systemPreferences.getMediaAccessStatus('screen');
      if (access === 'denied' || access === 'restricted') throw new Error('macOS Screen Recording permission is not available. Enable UXR Device Bridge in System Settings > Privacy & Security > Screen & System Audio Recording, then restart the app.');
    }
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: true });
    const ownSourceId = mainWindow?.getMediaSourceId?.();
    const visibleSources = sources.filter((source) => source.id !== ownSourceId && source.name && source.name !== 'Program Manager').slice(0, 80);
    return visibleSources.map((source) => ({ id: source.id, name: source.name, thumbnail: source.thumbnail.toDataURL() }));
  });
  ipcMain.handle('capture:select', async (_event, request) => {
    const revision = ++captureSelectionRevision;
    const sourceId = String(request?.sourceId ?? '');
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
    const source = sources.find((item) => item.id === sourceId);
    if (revision !== captureSelectionRevision) return { selected: false, superseded: true };
    if (!source) throw new Error('The selected application window is no longer available. Refresh the window list and select it again.');
    selectedCaptureSource = source;
    captureAudioRequested = request?.captureAudio === true;
    return { selected: true, audioRequested: captureAudioRequested };
  });
  ipcMain.handle('input:start', (_event, sourceId) => startInputHelper(sourceId));
  ipcMain.handle('gamepad:start', () => startGamepadHelper());
  ipcMain.handle('input:forward', (_event, payload) => {
    const clean = validateInputEnvelope(payload);
    if (!clean) return false;
    if (clean.type === 'gamepad') {
      if (!gamepadHelperAvailable || !gamepadProcess || gamepadProcess.stdin.writableLength > 64 * 1024) return false;
      try { gamepadProcess.stdin.write(`${JSON.stringify(clean)}\n`); return true; } catch { return false; }
    }
    if (!inputHelperAvailable || !inputProcess || !selectedWindowHandle || inputProcess.stdin.writableLength > 64 * 1024) return false;
    try { inputProcess.stdin.write(`${JSON.stringify(clean)}\n`); return true; } catch { return false; }
  });
  ipcMain.handle('input:release', () => { releaseRemoteInput(); return true; });
  ipcMain.handle('input:stop', () => { stopInputHelper(true); return true; });
  ipcMain.handle('applications:refresh', () => refreshApplicationLibrary());
  ipcMain.handle('applications:launch', (_event, applicationId) => launchApprovedApplication(applicationId));
  ipcMain.handle('startup:get', () => ({ enabled: app.getLoginItemSettings().openAtLogin }));
  ipcMain.handle('startup:set', (_event, enabled) => {
    const value = enabled === true;
    app.setLoginItemSettings({ openAtLogin: value, path: process.execPath, args: ['--hidden'] });
    return { enabled: app.getLoginItemSettings().openAtLogin };
  });
  ipcMain.handle('updates:check', () => checkForUpdates());
  ipcMain.handle('updates:download', async () => { if (activeSessionId) throw new Error('Updates are paused while a streaming session is active.'); await autoUpdater.downloadUpdate(); return { started: true }; });
  ipcMain.handle('updates:install', () => { if (activeSessionId) throw new Error('Stop the active session before installing an update.'); autoUpdater.quitAndInstall(false, true); return { started: true }; });
  ipcMain.handle('device:recover', async (_event, sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length > 100) throw new Error('Invalid session ID.');
    const recovered = await deviceApiRequest(`/v1/device-bridge/sessions/${encodeURIComponent(sessionId)}/recover`, { method: 'POST', body: '{}' });
    activeSessionId = sessionId;
    await persistActiveSession();
    return recovered;
  });
  createTray();
  createWindow();
  if (process.argv.includes('--hidden')) mainWindow.hide();
  if (app.isPackaged) setTimeout(() => { if (!activeSessionId) void checkForUpdates(); }, 60_000).unref();
  app.on('activate', showMainWindow);
});
app.on('before-quit', (event) => {
  if (!quitAfterSessionStop && activeSessionId && deviceCredential) {
    event.preventDefault();
    quitAfterSessionStop = true;
    const sessionId = activeSessionId;
    deviceApiRequest(`/v1/device-bridge/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST', body: '{}' })
      .catch((error) => console.warn('[UXR] Could not confirm session stop during shutdown:', error.message))
      .finally(async () => { activeSessionId = null; await persistActiveSession().catch(() => undefined); stopInputHelper(true); app.quit(); });
    return;
  }
  stopInputHelper(true);
});
app.on('before-quit', () => { isQuitting = true; });
app.on('will-quit', () => { try { tray?.destroy(); } catch {} tray = null; });
