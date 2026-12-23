const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('uxrBridge', Object.freeze({
  getVersion: () => ipcRenderer.invoke('app:version'),
  getPlatform: () => ipcRenderer.invoke('app:platform'),
  getMacPermissions: () => ipcRenderer.invoke('mac:permissions'),
  requestMacAccessibility: () => ipcRenderer.invoke('mac:request-accessibility'),
  openMacPrivacySettings: (kind) => ipcRenderer.invoke('mac:open-privacy-settings', kind),
  loadCredential: () => ipcRenderer.invoke('credential:load'),
  pairDevice: (value) => ipcRenderer.invoke('device:pair', value),
  nextCommand: () => ipcRenderer.invoke('device:next'),
  acknowledgeCommand: (commandId) => ipcRenderer.invoke('device:ack', commandId),
  markSessionActive: (sessionId) => ipcRenderer.invoke('device:session-active', sessionId),
  markSessionInactive: (sessionId) => ipcRenderer.invoke('device:session-inactive', sessionId),
  stopSession: (sessionId) => ipcRenderer.invoke('device:stop-session', sessionId),
  unpairDevice: () => ipcRenderer.invoke('device:unpair'),
  clearCredential: () => ipcRenderer.invoke('credential:clear'),
  refreshApplications: () => ipcRenderer.invoke('applications:refresh'),
  launchApplication: (applicationId) => ipcRenderer.invoke('applications:launch', applicationId),
  getStartupSetting: () => ipcRenderer.invoke('startup:get'),
  setStartupSetting: (enabled) => ipcRenderer.invoke('startup:set', enabled),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  downloadUpdate: () => ipcRenderer.invoke('updates:download'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  recoverSession: (sessionId) => ipcRenderer.invoke('device:recover', sessionId),
  listWindows: () => ipcRenderer.invoke('windows:list'),
  selectCapture: (sourceId, captureAudio) => ipcRenderer.invoke('capture:select', { sourceId, captureAudio: captureAudio === true }),
  startInput: (sourceId) => ipcRenderer.invoke('input:start', sourceId),
  startGamepad: () => ipcRenderer.invoke('gamepad:start'),
  forwardInput: (payload) => ipcRenderer.invoke('input:forward', payload),
  releaseInput: () => ipcRenderer.invoke('input:release'),
  stopInput: () => ipcRenderer.invoke('input:stop'),
  onGamepadStatus: (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('gamepad:status', listener);
    return () => ipcRenderer.removeListener('gamepad:status', listener);
  },
  onUpdatesStatus: (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('updates:status', listener);
    return () => ipcRenderer.removeListener('updates:status', listener);
  },
  onInputStatus: (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('input:status', listener);
    return () => ipcRenderer.removeListener('input:status', listener);
  }
}));
