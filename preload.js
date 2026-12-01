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

function capProviderDefinition(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const text = (value, max) => String(value == null ? '' : value).slice(0, max);
  // Only copy fields the caller supplied. Omitted fields must not overwrite
  // an existing provider value during a partial update.
  const out = {};
  const put = (key, value) => { if (raw[key] !== undefined) out[key] = value; };
  put('id', text(raw.id, 40));
  put('name', text(raw.name, 80));
  put('description', text(raw.description, 240));
  put('protocol', text(raw.protocol, 40));
  put('adapterId', text(raw.adapterId, 40));
  put('endpoint', text(raw.endpoint, 2000));
  put('allowLocal', raw.allowLocal === true);
  put('model', text(raw.model, 120));
  put('modelName', text(raw.modelName, 120));
  if (Array.isArray(raw.models)) out.models = raw.models.slice(0, 100).map(model => ({
    id: text(model && model.id, 120), name: text(model && model.name, 120),
  }));
  if (Array.isArray(raw.customHeaders)) out.customHeaders = raw.customHeaders.slice(0, 16).map(header => ({
    name: text(header && header.name, 64), value: text(header && header.value, 256),
  }));
  put('organizationId', text(raw.organizationId, 120));
  put('apiVersion', text(raw.apiVersion, 60));
  put('streaming', raw.streaming !== false);
  if (raw.capabilities && typeof raw.capabilities === 'object' && !Array.isArray(raw.capabilities)) {
    out.capabilities = Object.assign({}, raw.capabilities);
  }
  put('enabled', raw.enabled === true);
  put('temperature', typeof raw.temperature === 'number' ? raw.temperature : 0.3);
  put('maxTokens', Number.isInteger(raw.maxTokens) ? raw.maxTokens : 1200);
  put('timeoutMs', Number.isInteger(raw.timeoutMs) ? raw.timeoutMs : 30000);
  put('presetId', text(raw.presetId, 40));
  return out;
}

function capAiChat(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const messages = Array.isArray(payload.messages) ? payload.messages.slice(0, 40).map(message => ({
    role: String((message && message.role) || '').slice(0, 20),
    content: String((message && message.content) || '').slice(0, 12000),
  })) : [];
  // Page content is read by the main process, never accepted from here. Only
  // the consent marker is forwarded so validation can require a fresh token.
  const pageContext = payload.pageContext && typeof payload.pageContext === 'object' && !Array.isArray(payload.pageContext)
    ? { consent: payload.pageContext.consent === true, text: '', url: '' }
    : undefined;
  return {
    requestId: String(payload.requestId || '').slice(0, 40),
    mode: String(payload.mode || '').slice(0, 40),
    messages,
    pageContext,
    consentToken: String(payload.consentToken || '').slice(0, 80),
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
  updateDownload: (info) => ipcRenderer.invoke('update-download', info && typeof info === 'object' ? {
    tag: String(info.tag || '').slice(0, 60),
    url: String(info.url || '').slice(0, 300),
    notes: String(info.notes || '').slice(0, 6000),
    asset: info.asset && typeof info.asset === 'object' ? {
      name: String(info.asset.name || '').slice(0, 120),
      url: String(info.asset.url || '').slice(0, 500),
      size: Number(info.asset.size) || 0,
    } : null,
    shaAsset: info.shaAsset && typeof info.shaAsset === 'object' ? {
      name: String(info.shaAsset.name || '').slice(0, 120),
      url: String(info.shaAsset.url || '').slice(0, 500),
    } : null,
  } : null),
  updateCancel: () => ipcRenderer.invoke('update-cancel'),
  updateApply: () => ipcRenderer.invoke('update-apply'),
  onUpdateProgress: (cb) => subscribe('update-download-progress', cb),
  openRelease: (url) => ipcRenderer.invoke('open-release', String(url || '').slice(0, 300)),
  accountState: () => ipcRenderer.invoke('account-state'),
  accountSignInGoogle: () => ipcRenderer.invoke('account-sign-in-google'),
  accountSignOut: () => ipcRenderer.invoke('account-sign-out'),
  performanceMetrics: () => ipcRenderer.invoke('performance-metrics'),

  onDownloadStart: (cb) => subscribe('download-start', cb),
  onDownloadProgress: (cb) => subscribe('download-progress', cb),
  onDownloadDone: (cb) => subscribe('download-done', cb),
  onTabFaviconUpdated: (cb) => subscribe('tab-favicon-updated', cb),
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
  // The renderer may only ask main to start the consent flow; it cannot pass
  // page text, cannot approve and cannot forge a token.
  aiConsentRequest: (request) => ipcRenderer.invoke('ai-consent-request', {
    requestId: String((request && request.requestId) || '').slice(0, 40),
    mode: String((request && request.mode) || '').slice(0, 40),
    messages: Array.isArray(request && request.messages)
      ? request.messages.slice(0, 40).map(message => ({
        role: String((message && message.role) || '').slice(0, 20),
        content: String((message && message.content) || '').slice(0, 12000),
      }))
      : [],
  }),
  aiClearHistory: () => ipcRenderer.invoke('ai-clear-history'),
  copyAiText: (text) => ipcRenderer.invoke('copy-ai-text', String(text || '').slice(0, 60000)),
  aiExtractPage: () => ipcRenderer.invoke('ai-extract-page'),
  onAiChunk: (cb) => subscribe('ai-chunk', cb),
  onAiDone: (cb) => subscribe('ai-done', cb),
  onAiError: (cb) => subscribe('ai-error', cb),
  onAiSelection: (cb) => subscribe('ai-selection', cb),

  // Multi-provider management. The main process validates every field again;
  // no credential is ever returned from these calls.
  aiProviderList: () => ipcRenderer.invoke('ai-provider-list'),
  aiProviderAdd: (definition) => ipcRenderer.invoke('ai-provider-add', capProviderDefinition(definition)),
  aiProviderUpdate: (id, patch) => ipcRenderer.invoke('ai-provider-update', {
    id: String(id || '').slice(0, 40), patch: capProviderDefinition(patch),
  }),
  aiProviderRemove: (id) => ipcRenderer.invoke('ai-provider-remove', String(id || '').slice(0, 40)),
  aiProviderActivate: (id) => ipcRenderer.invoke('ai-provider-activate', String(id || '').slice(0, 40)),
  aiProviderDefault: (id) => ipcRenderer.invoke('ai-provider-default', String(id || '').slice(0, 40)),
  aiProviderDuplicate: (id) => ipcRenderer.invoke('ai-provider-duplicate', String(id || '').slice(0, 40)),
  aiProviderKey: (id, key, decision) => ipcRenderer.invoke('ai-provider-key', {
    id: String(id || '').slice(0, 40),
    key: String(key || '').slice(0, 512),
    decision: String(decision || '').slice(0, 20),
  }),
  aiProviderClearKey: (id) => ipcRenderer.invoke('ai-provider-clear-key', String(id || '').slice(0, 40)),
  aiProviderTest: (id) => ipcRenderer.invoke('ai-provider-test', String(id || '').slice(0, 40)),
  aiProviderCopy: (id) => ipcRenderer.invoke('ai-provider-copy', String(id || '').slice(0, 40)),
  aiModelsList: (id) => ipcRenderer.invoke('ai-models-list', String(id || '').slice(0, 40)),
  aiModelsRefresh: (id) => ipcRenderer.invoke('ai-models-refresh', String(id || '').slice(0, 40)),
  aiModelAdd: (id, model) => ipcRenderer.invoke('ai-model-add', {
    id: String(id || '').slice(0, 40),
    model: {
      id: String((model && model.id) || '').slice(0, 120),
      name: String((model && model.name) || '').slice(0, 120),
      contextWindow: model && model.contextWindow,
      capabilities: model && model.capabilities,
    },
  }),
  aiModelUpdate: (id, modelId, model) => ipcRenderer.invoke('ai-model-update', {
    id: String(id || '').slice(0, 40),
    modelId: String(modelId || '').slice(0, 120),
    model: {
      id: String((model && model.id) || '').slice(0, 120),
      name: String((model && model.name) || '').slice(0, 120),
      contextWindow: model && model.contextWindow,
      capabilities: model && model.capabilities,
    },
  }),
  aiModelRemove: (id, modelId) => ipcRenderer.invoke('ai-model-remove', {
    id: String(id || '').slice(0, 40), modelId: String(modelId || '').slice(0, 120),
  }),
  aiModelSelect: (id, modelId) => ipcRenderer.invoke('ai-model-select', {
    id: String(id || '').slice(0, 40), modelId: String(modelId || '').slice(0, 120),
  }),
  aiResultCodes: () => ipcRenderer.invoke('ai-result-codes'),
});
