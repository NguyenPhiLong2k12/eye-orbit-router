const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eyeOrbitDesktop', Object.freeze({
  platform: process.platform,
  isDesktop: true,
  signInWithGoogle: (clientId, options = {}) => ipcRenderer.invoke('auth:google', { clientId, ...options }),
  cancelGoogleSignIn: () => ipcRenderer.send('auth:google:cancel'),
  restoreCloudSession: () => ipcRenderer.invoke('cloud:restore'),
  saveCloudData: data => ipcRenderer.invoke('cloud:save-data', data),
  signOutOfCloud: () => ipcRenderer.invoke('cloud:sign-out'),
  getProviderCredentialStatus: () => ipcRenderer.invoke('provider:credential-status'),
  saveProviderCredential: data => ipcRenderer.invoke('provider:credential-save', data),
  removeProviderCredential: data => ipcRenderer.invoke('provider:credential-remove', data),
  connectLocalAi: data => ipcRenderer.invoke('provider:local-login', data),
  openChatGPTDesktop: data => ipcRenderer.invoke('provider:chatgpt-desktop-open', data),
  finishChatGPTDesktopSignIn: data => ipcRenderer.invoke('provider:chatgpt-desktop-finish', data),
  getDevicePermissions: () => ipcRenderer.invoke('device:permissions'),
  allowLocalAi: allowed => ipcRenderer.invoke('device:allow-local-ai', allowed),
  copyText: text => ipcRenderer.invoke('clipboard:write', text),
  sendChat: payload => ipcRenderer.invoke('chat:send', payload),
  chooseProjectFolder: () => ipcRenderer.invoke('project:choose-folder'),
  chooseProjectFiles: () => ipcRenderer.invoke('project:choose-files'),
  releaseProjectFiles: ids => ipcRenderer.invoke('project:release-files', ids),
  onNavigate: callback => {
    const listener = (_event, page) => callback(page);
    ipcRenderer.on('app:navigate', listener);
    return () => ipcRenderer.removeListener('app:navigate', listener);
  },
}));
