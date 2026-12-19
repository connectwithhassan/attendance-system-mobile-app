'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tmsDesktop', {
  isElectron: true,
  platform: process.platform,
  syncDevice: (ip, port = 4370) => ipcRenderer.invoke('zk:sync', { ip, port }),
  saveFile: (filename, mimeType, base64Data) =>
    ipcRenderer.invoke('file:save', { filename, mimeType, base64Data }),
  openFile: (filePath) => ipcRenderer.invoke('file:open', { filePath }),
  showInFolder: (filePath) => ipcRenderer.invoke('file:showInFolder', { filePath }),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', { url }),
  googleSignIn: (authUrl, redirectUri) =>
    ipcRenderer.invoke('auth:googleSignIn', { authUrl, redirectUri }),
  checkUpdate: (repo) => ipcRenderer.invoke('app:checkUpdate', { repo }),
  installUpdate: (downloadUrl) => ipcRenderer.invoke('app:installUpdate', { downloadUrl }),
  onUpdateProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('app:updateProgress', handler);
    return () => ipcRenderer.removeListener('app:updateProgress', handler);
  },
});
