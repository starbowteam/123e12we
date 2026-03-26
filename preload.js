const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  logToFile: (message) => ipcRenderer.send('log-to-file', message),
  getUserApiKey: () => ipcRenderer.invoke('get-user-api-key'),
  saveUserApiKey: (key) => ipcRenderer.send('save-user-api-key', key),
  clearUserApiKey: () => ipcRenderer.send('clear-user-api-key'),
  openAuthWindow: () => ipcRenderer.invoke('open-auth-window')
});