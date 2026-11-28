const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('electronAPI', {
  minimize: () => ipcRenderer.send('minimize'),
  maximize: () => ipcRenderer.send('maximize'),
  toggleFullscreen: () => ipcRenderer.send('toggle-fullscreen'),
  close: () => ipcRenderer.invoke('close'),
  openDevTools: () => ipcRenderer.send('open-webview-devtools'),
  isMaximized: () => ipcRenderer.invoke('isMaximized'),
  setActiveWebview: (id) => ipcRenderer.send('set-active-webview', Number(id)),

  getSession: () => ipcRenderer.invoke('get-session'),
  saveSession: (snapshot) => ipcRenderer.send('save-session', snapshot),
  saveSessionNow: (snapshot) => ipcRenderer.invoke('save-session-now', snapshot),
  setHttpsOnly: (on) => ipcRenderer.send('set-https-only', !!on),
  allowHttpOnce: (url) => ipcRenderer.invoke('allow-http-once', String(url || '').slice(0, 2000)),

  setAdblockConfig: (enabled, sites) => ipcRenderer.send('set-adblock-config', !!enabled, Array.isArray(sites) ? sites.slice(0, 100) : []),
  adblockStatus: () => ipcRenderer.invoke('adblock-status'),
  updateAdblock: () => ipcRenderer.invoke('update-adblock'),
  onAdblockStats: (cb) => subscribe('adblock-stats', cb),

  clearBrowsingData: (payload) => ipcRenderer.invoke('clear-browsing-data', payload),
  copyPageUrl: (url) => ipcRenderer.invoke('copy-page-url', String(url || '').slice(0, 2000)),
  capturePage: (id) => ipcRenderer.invoke('capture-page', Number(id)),
  readBookmarkFile: () => ipcRenderer.invoke('read-bookmark-file'),
  writeBookmarkFile: (text) => ipcRenderer.invoke('write-bookmark-file', String(text || '').slice(0, 5000000)),

  checkUpdate: () => ipcRenderer.invoke('check-update'),
  openRelease: (url) => ipcRenderer.invoke('open-release', String(url || '').slice(0, 300)),
  performanceMetrics: () => ipcRenderer.invoke('performance-metrics'),

  onDownloadStart: (cb) => subscribe('download-start', cb),
  onDownloadProgress: (cb) => subscribe('download-progress', cb),
  onDownloadDone: (cb) => subscribe('download-done', cb),
  downloadAction: (action, id) => ipcRenderer.invoke('download-action', String(action || '').slice(0, 20), String(id || '').slice(0, 100)),

  loadExtension: () => ipcRenderer.invoke('load-extension'),
  onOpenUrl: (cb) => subscribe('open-url', cb),
  onBrowserShortcut: (cb) => subscribe('browser-shortcut', cb),
  setDownloadsFolder: (dir) => ipcRenderer.send('set-downloads-folder', String(dir || '').slice(0, 260)),
  setMemorySaver: (on) => ipcRenderer.send('set-memory-saver', !!on),

  // Chrome Web Store: the argument is an extension ID or a Web Store URL.
  // The main process validates it and refuses anything that is not an ID,
  // so the renderer can never point this at an arbitrary host.
  storeInstall: (idOrUrl) => ipcRenderer.invoke('store-install', String(idOrUrl || '').slice(0, 500)),
  storeInstallFile: () => ipcRenderer.invoke('store-install-file'),
  storeRemove: (id) => ipcRenderer.invoke('store-remove', String(id || '').slice(0, 40)),
  storeList: () => ipcRenderer.invoke('store-list'),
});
