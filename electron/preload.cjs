const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('graphicllmDesktop', {
  openCapture: () => ipcRenderer.invoke('capture:open'),
  openMain: () => ipcRenderer.invoke('capture:main'),
  captureScreen: () => ipcRenderer.invoke('capture:screen'),
  submitCapture: (item) => ipcRenderer.invoke('capture:submit', item),
  pendingCaptures: () => ipcRenderer.invoke('capture:pending'),
  ackCapture: (id) => ipcRenderer.invoke('capture:ack', id),
  overlayImage: () => ipcRenderer.invoke('capture:overlay-image'),
  finishCapture: (image) => ipcRenderer.invoke('capture:finish', image),
  cancelCapture: () => ipcRenderer.invoke('capture:cancel'),
  onCapturesReady: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('capture:ready', listener);
    return () => ipcRenderer.removeListener('capture:ready', listener);
  },
  onCaptureImage: (callback) => {
    const listener = (_event, image) => callback(image);
    ipcRenderer.on('capture:image', listener);
    return () => ipcRenderer.removeListener('capture:image', listener);
  },
  request: (payload) => ipcRenderer.send('ai:start', payload),
  cancel: (id) => ipcRenderer.send('ai:cancel', id),
  getSecret: (id) => ipcRenderer.invoke('secret:get', id),
  setSecret: (id, value) => ipcRenderer.invoke('secret:set', id, value),
  deleteSecret: (id) => ipcRenderer.invoke('secret:delete', id),
  edit: (command) => ipcRenderer.send('workspace:edit', command),
  openWorkspaceFile: () => ipcRenderer.invoke('workspace:open-file'),
  bindWorkspaceFile: (id, token) => ipcRenderer.invoke('workspace:bind-file', id, token),
  saveWorkspaceFile: (id, data) => ipcRenderer.invoke('workspace:save-file', id, data),
  printPdf: (name) => ipcRenderer.invoke('workspace:print-pdf', name),
  onShortcut: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('workspace:shortcut', listener);
    return () => ipcRenderer.removeListener('workspace:shortcut', listener);
  },
  subscribe: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ai:chunk', listener);
    return () => ipcRenderer.removeListener('ai:chunk', listener);
  },
});
