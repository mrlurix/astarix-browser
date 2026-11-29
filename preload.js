const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {};
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

function capAiConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return config;
  return {
    enabled: config.enabled === true,
    providerId: String(config.providerId || '').slice(0, 40),
    displayName: String(config.displayName || '').slice(0, 80),
    endpoint: String(config.endpoint || '').slice(0, 2000),
    model: String(config.model || '').slice(0, 120),
    temperature: typeof config.temperature === 'number' ? config.temperature : 0.3,
    maxTokens: Number.isInteger(config.maxTokens) ? config.maxTokens : 1200,
    timeoutMs: Number.isInteger(config.timeoutMs) ? config.timeoutMs : 30000,
    allowLocal: config.allowLocal === true,
  };
}

function capAiChat(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const messages = Array.isArray(payload.messages) ? payload.messages.slice(0, 40).map(message => ({
    role: String((message && message.role) || '').slice(0, 20),
    content: String((message && message.content) || '').slice(0, 12000),
  })) : [];
  const pageContext = payload.pageContext && typeof payload.pageContext === 'object' && !Array.isArray(payload.pageContext)
    ? {
      consent: payload.pageContext.consent === true,
      text: String(payload.pageContext.text || '').slice(0, 24000),
      url: String(payload.pageContext.url || '').slice(0, 2000),
    }
    : undefined;
  return {
    requestId: String(payload.requestId || '').slice(0, 40),
    mode: String(payload.mode || '').slice(0, 40),
    messages,
    pageContext,
  };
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

  // AI: the renderer never holds a key and never makes a provider request.
  // Values are capped here and validated again in the main process.
  aiState: () => ipcRenderer.invoke('ai-state'),
  aiProviders: () => ipcRenderer.invoke('ai-providers'),
  aiConfigure: (config) => ipcRenderer.invoke('ai-configure', capAiConfig(config)),
  aiSetKey: (key, decision) => ipcRenderer.invoke('ai-set-key', {
    key: String(key || '').slice(0, 512),
    decision: String(decision || '').slice(0, 20),
  }),
  aiClearKey: () => ipcRenderer.invoke('ai-clear-key'),
  aiTest: () => ipcRenderer.invoke('ai-test'),
  aiChat: (payload) => ipcRenderer.invoke('ai-chat', capAiChat(payload)),
  aiCancel: (requestId) => ipcRenderer.send('ai-cancel', String(requestId || '').slice(0, 40)),
  aiClearHistory: () => ipcRenderer.invoke('ai-clear-history'),
  copyAiText: (text) => ipcRenderer.invoke('copy-ai-text', String(text || '').slice(0, 60000)),
  aiExtractPage: () => ipcRenderer.invoke('ai-extract-page'),
  onAiChunk: (cb) => subscribe('ai-chunk', cb),
  onAiDone: (cb) => subscribe('ai-done', cb),
  onAiError: (cb) => subscribe('ai-error', cb),
  onAiSelection: (cb) => subscribe('ai-selection', cb),
});
