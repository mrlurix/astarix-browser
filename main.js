const { app, BrowserWindow, session, ipcMain, dialog, webContents, Menu, clipboard, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const storeClient = require('./lib/store-client');
const { parseCrx, extractZip } = require('./lib/crx');
const { screenManifest } = require('./lib/extension-guard');
const sessionStore = require('./lib/session-store');
const adblock = require('./lib/adblock');
const updater = require('./lib/updater');
const { UpdateManager } = require('./lib/update-manager');
const { AccountManager } = require('./lib/account-manager');
const bookmarkFormat = require('./lib/bookmarks');
const validation = require('./lib/validation');
const { createRendererSender } = require('./lib/renderer-bridge');
const aiValidation = require('./lib/ai/ai-validation');
const { AIStorage } = require('./lib/ai/ai-storage');
const { AIManager } = require('./lib/ai/ai-manager');

let mainWindow;
const sendToRenderer = createRendererSender(() => mainWindow);
// A single pending save path was a race: any other download that started in
// the same window could consume it. It is now bound to one exact URL and
// expires quickly, so an unrelated download can never be written there.
let pendingSave = null; // { path, url, ts }
let customDownloadsDir = '';
let httpsOnly = false;
let activeWebContentsId = 0;
let closing = false;
let sessionSnapshot = sessionStore.emptySession();
let sessionWriteTimer = null;
const activeDownloads = new Map();
const completedDownloads = new Map();
const httpOverrides = new Map();
const upgradeFailures = new Map();
const { canonicalHttpUrl, httpsUrlOf } = validation;

// AI credentials and configuration live in main-process-owned files. The
// renderer only ever sees a public status object with a masked key flag.
const aiStorage = new AIStorage({ userDataDir: path.join(app.getPath('userData'), 'ai') });
const aiManager = new AIManager({ storage: aiStorage });
let accountManager = null;
const updateManager = new UpdateManager();

let adblockEnabled = true;
let trustedSites = [];
let adblockRules = new Set(adblock.BUILTIN_RULES);
let adblockUpdatedAt = 0;
let adblockSource = 'builtin';
let adblockStats = { blocked: 0 };
let adblockStatsTimer = null;

function publishAdblockStats() {
  if (adblockStatsTimer) return;
  adblockStatsTimer = setTimeout(() => {
    adblockStatsTimer = null;
    sendHost('adblock-stats', {
      blocked: adblockStats.blocked,
      enabled: adblockEnabled,
      rules: adblockRules.size,
      source: adblockSource,
      updatedAt: adblockUpdatedAt,
    });
  }, 250);
  if (adblockStatsTimer.unref) adblockStatsTimer.unref();
}

const sessionFile = () => path.join(app.getPath('userData'), 'session.json');
const adblockCacheFile = () => path.join(app.getPath('userData'), 'adblock-rules.json');

// Chrome Web Store extensions are unpacked into our own app-data folder and
// remembered here so they can be re-loaded on the next launch.
const storeRootDir = path.join(app.getPath('userData'), 'store-extensions');
let storeInstalled = [];

const blockedSwitches = [
  'remote-debugging-port',
  'remote-debugging-pipe',
  'inspect',
  'inspect-brk',
  'no-sandbox',
  'disable-web-security',
  'allow-running-insecure-content',
  'load-extension',
  'proxy-server',
  'proxy-bypass-list',
  'host-resolver-rules',
  'disable-site-isolation-trials',
  // Certificate validation is never negotiable in a browser. Accepting these
  // switches would turn every HTTPS-only guarantee into a silent MITM risk.
  'ignore-certificate-errors',
  'ignore-certificate-errors-spki-list',
  'allow-insecure-localhost',
  'user-data-dir',
];
for (const s of blockedSwitches) {
  if (app.commandLine.hasSwitch(s)) {
    console.error('Blocked switch:', s);
    app.exit(1);
    process.exit(1);
  }
}
const df = app.commandLine.getSwitchValue('disable-features') || '';
if (df.includes('RendererCodeIntegrity') || df.includes('OutOfBlinkCors') || df.includes('IsolateOrigins') || df.includes('site-per-process')) {
  console.error('Blocked disable-features:', df);
  app.exit(1);
  process.exit(1);
}
const no = process.env.NODE_OPTIONS || '';
if (no.includes('--inspect') || no.includes('--require') || no.includes('--import') || process.env.ELECTRON_RUN_AS_NODE) {
  console.error('Blocked node injection');
  app.exit(1);
  process.exit(1);
}
for (const a of process.execArgv) {
  if (a.includes('--inspect')) {
    console.error('Blocked inspector argv');
    app.exit(1);
    process.exit(1);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// -- Resource tuning ------------------------------------------------
// Chromium is built for speed on big machines. On a small one that is the
// wrong trade: the GPU process alone costs ~100 MB and the utility process
// another ~45 MB, none of which are needed to read a web page.
//
// Flags are decided once, before the app is ready, so the memory saver is a
// launch-time setting driven by a small marker file that the renderer
// updates when the user toggles Performance mode in Settings.

const os = require('os');
const totalMemGB = os.totalmem() / (1024 * 1024 * 1024);
const coreCount = os.cpus().length;
const LOW_END = coreCount <= 2 || totalMemGB <= 4;

function memorySaverFile() {
  return path.join(app.getPath('userData'), 'memory-saver.flag');
}

function memorySaverEnabled() {
  try {
    return fs.existsSync(memorySaverFile());
  } catch (_) {
    return false;
  }
}

function appendFeature(list) {
  if (!list.length) return;
  app.commandLine.appendSwitch('disable-features', list.join(','));
}

function applyProcessFlags() {
  const saver = memorySaverEnabled();
  const lean = saver || LOW_END;

  // Features that cost CPU for no benefit in a small browser.
  const base = [
    'Translate',
    'MediaRouter',
    'CalculateNativeWinOcclusion',
    'BackForwardCache',
    'InterestFeedContentSuggestions',
    'OptimizationHints',
    'AutofillServerCommunication',
    'MediaEngagementBypassAutoplayPolicies',
    'DialMediaRouteProvider',
  ];
  const leanExtra = [
    'AudioServiceOutOfProcess',
    'ExtensionManifestV2Disabled',
    'LazyFrameLoading',
    'GlobalMediaControls',
  ];

  app.commandLine.appendSwitch('disable-component-update');
  app.commandLine.appendSwitch('disable-domain-reliability');
  app.commandLine.appendSwitch('disable-sync');
  app.commandLine.appendSwitch('no-first-run');
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('disable-breakpad');
  app.commandLine.appendSwitch('disable-crash-reporter');
  app.commandLine.appendSwitch('no-service-autorun');
  app.commandLine.appendSwitch('no-pings');
  app.commandLine.appendSwitch('disable-client-side-phishing-detection');
  app.commandLine.appendSwitch('metrics-recording-only');
  app.commandLine.appendSwitch('enable-aggressive-domstorage-flushing');
  app.commandLine.appendSwitch('disk-cache-size', String(lean ? 8 * 1024 * 1024 : 64 * 1024 * 1024));
  app.commandLine.appendSwitch('media-cache-size', '1');
  app.commandLine.appendSwitch('num-raster-threads', '1');

  if (lean) {
    // The single biggest win: the GPU process costs ~100 MB of working set
    // and is pure overhead for ordinary page rendering.
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('disable-gpu-compositing');
    app.commandLine.appendSwitch('in-process-gpu');
    app.commandLine.appendSwitch('disable-partial-raster');
    app.commandLine.appendSwitch('disable-back-forward-cache');
    app.commandLine.appendSwitch('renderer-process-limit', '2');
    // The utility process (network service) costs ~45 MB on its own. Folding
    // it into the browser process removes a whole process for free.
    // NOTE: 'NetworkServiceInProcess' was tried here and removed on purpose.
    // Measured saving was ~1.4 MB (and it did not remove the utility
    // process), while folding the network service into the browser process
    // weakens isolation if a renderer is ever compromised. Bad trade.
    app.commandLine.appendSwitch('js-flags', '--max-old-space-size=192 --max-semi-space-size=2');
    appendFeature(base.concat(leanExtra));
  } else {
    app.commandLine.appendSwitch('disable-features', base.join(','));
    app.commandLine.appendSwitch('js-flags', '--max-old-space-size=1024');
  }

  console.log('Startup profile: ' + (saver ? 'memory-saver' : LOW_END ? 'low-end' : 'default') +
    ' cores=' + coreCount + ' ram=' + totalMemGB.toFixed(1) + 'GB');
}

// Must run before app is ready.
applyProcessFlags();

function sendHost(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function flushSession() {
  if (sessionWriteTimer) {
    clearTimeout(sessionWriteTimer);
    sessionWriteTimer = null;
  }
  try {
    sessionStore.saveSession(sessionFile(), sessionSnapshot);
    return true;
  } catch (err) {
    console.error('Session save failed:', err.message);
    return false;
  }
}

function queueSessionSave(snapshot) {
  const clean = validation.sanitizeSession(snapshot);
  if (!clean) return;
  sessionSnapshot = clean;
  if (sessionWriteTimer) return;
  // Coalesce navigation bursts into one small atomic disk write.
  sessionWriteTimer = setTimeout(() => {
    sessionWriteTimer = null;
    flushSession();
  }, 700);
  if (sessionWriteTimer.unref) sessionWriteTimer.unref();
}

function findGuestById(id) {
  if (!validation.validWebContentsId(id)) return null;
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const guest = webContents.fromId(id);
  if (!guest || guest.isDestroyed() || guest.getType() !== 'webview') return null;
  if (!guest.hostWebContents || guest.hostWebContents.id !== mainWindow.webContents.id) return null;
  return guest;
}

function findActiveGuest() {
  if (activeWebContentsId) {
    const selected = findGuestById(activeWebContentsId);
    if (selected) return selected;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  return webContents.getAllWebContents().find(wc =>
    wc.getType() === 'webview' && wc.hostWebContents && wc.hostWebContents.id === mainWindow.webContents.id
  ) || null;
}

function applyGuestThrottling() {
  for (const wc of webContents.getAllWebContents()) {
    if (wc.getType() !== 'webview') continue;
    if (!wc.hostWebContents || !mainWindow || mainWindow.isDestroyed() || wc.hostWebContents.id !== mainWindow.webContents.id) continue;
    const active = wc.id === activeWebContentsId;
    try { wc.setBackgroundThrottling(!active); } catch (_) {}
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 700,
    minWidth: 400,
    minHeight: 300,
    frame: false,
    titleBarStyle: 'hidden',
    icon: path.join(__dirname, 'renderer', 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: true,
    },
  });

  // Idle CPU: hidden guests should not keep running timers.
  const setGuestIdle = (idle) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    for (const wc of webContents.getAllWebContents()) {
      if (wc.getType() !== 'webview') continue;
      if (wc.hostWebContents && wc.hostWebContents.id === mainWindow.webContents.id) {
        try { wc.setBackgroundThrottling(idle || wc.id !== activeWebContentsId); } catch (_) {}
      }
    }
  };
  mainWindow.on('blur', () => setGuestIdle(true));
  mainWindow.on('focus', () => setGuestIdle(false));
  mainWindow.on('closed', () => aiManager.clearConsents());

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' } });
  });

  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (adblockEnabled && adblock.isBlockedRequest(details, adblockRules, trustedSites)) {
      adblockStats.blocked++;
      publishAdblockStats();
      callback({ cancel: true });
      return;
    }
    // Main-process authority for HTTPS-only. will-navigate is not emitted for
    // loadURL/goBack/goForward/reload or for a restored session entry, so the
    // network layer is the only place that covers every navigation path.
    // Electron reports the guest document as `mainFrame` (camelCase) here;
    // accept both spellings so the guard cannot silently miss it.
    if (httpsOnly && (details.resourceType === 'mainFrame' || details.resourceType === 'main_frame') && details.url) {
      const url = canonicalHttpUrl(details.url);
      if (url && url.startsWith('http:')) {
        const id = details.webContentsId || 0;
        const override = httpOverrides.get(id);
        if (override && canonicalHttpUrl(override.url) === url && Date.now() - override.ts < 30000) {
          httpOverrides.delete(id);
          const failure = upgradeFailures.get(id);
          if (failure && failure.http === url) upgradeFailures.delete(id);
        } else {
          const upgraded = httpsUrlOf(url);
          if (!upgradeFailures.has(id) || upgradeFailures.get(id).https !== upgraded) {
            upgradeFailures.set(id, { http: url, https: upgraded, ts: Date.now(), prompted: false });
          }
          callback({ redirectURL: upgraded });
          return;
        }
      }
    }
    callback({ cancel: false });
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

function attachContextMenu(contents) {
  contents.on('context-menu', (_event, params) => {
    const hasSelection = params.selectionText && params.selectionText.trim().length > 0;
    const isEditable = params.isEditable;
    const template = [];

    if (contents.getType() === 'webview') {
      template.push({ label: 'Back', enabled: contents.canGoBack(), click: () => contents.goBack() });
      template.push({ label: 'Forward', enabled: contents.canGoForward(), click: () => contents.goForward() });
      template.push({ label: 'Reload', click: () => contents.reload() });
      template.push({ type: 'separator' });

      if (isEditable) {
        template.push({ label: 'Cut', enabled: hasSelection, click: () => contents.cut() });
        template.push({ label: 'Copy', enabled: hasSelection, click: () => contents.copy() });
        template.push({ label: 'Paste', click: () => contents.paste() });
        template.push({ type: 'separator' });
      } else if (hasSelection) {
        template.push({ label: 'Copy', click: () => contents.copy() });
        template.push({
          label: 'Explain selection with Astarix',
          click: () => mainWindow?.webContents.send('ai-selection', {
            text: String(params.selectionText).trim().slice(0, 24000),
          }),
        });
        template.push({ type: 'separator' });
      }

      if (params.linkURL && (params.linkURL.startsWith('http://') || params.linkURL.startsWith('https://'))) {
        const linkUrl = params.linkURL;
        template.push({ label: 'Open Link in New Tab', click: () => mainWindow?.webContents.send('open-url', linkUrl) });
        template.push({ label: 'Copy Link Address', click: () => clipboard.writeText(linkUrl) });
        template.push({ type: 'separator' });
      }

      if (params.mediaType === 'image' && params.srcURL && (params.srcURL.startsWith('http://') || params.srcURL.startsWith('https://'))) {
        const imgUrl = params.srcURL;
        template.push({
          label: 'Save Image As...',
          click: async () => {
            let defaultName = 'image.png';
            try { defaultName = sanitizeFilename(path.basename(new URL(imgUrl).pathname) || 'image.png'); } catch { defaultName = 'image.png'; }
            const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
              title: 'Save Image As',
              defaultPath: path.join(customDownloadsDir || app.getPath('downloads'), defaultName),
            });
            if (canceled || !filePath) return;
            pendingSave = { path: filePath, url: imgUrl, ts: Date.now() };
            contents.downloadURL(imgUrl);
          },
        });
        template.push({ type: 'separator' });
      }

      if (hasSelection) {
        const rawSel = params.selectionText.trim().slice(0, 500);
        const sel = rawSel;
        const label = sel.length > 30 ? sel.slice(0, 30) + '…' : sel;
        template.push({
          label: `Search Google for "${label}"`,
          click: () => mainWindow?.webContents.send('open-url', 'https://www.google.com/search?q=' + encodeURIComponent(sel)),
        });
        template.push({ type: 'separator' });
      }

      template.push({ label: 'Inspect', click: () => contents.openDevTools() });
    } else {
      if (isEditable) {
        template.push({ label: 'Cut', enabled: hasSelection, click: () => contents.cut() });
        template.push({ label: 'Copy', enabled: hasSelection, click: () => contents.copy() });
        template.push({ label: 'Paste', click: () => contents.paste() });
        template.push({ type: 'separator' });
      }
      template.push({ label: 'Inspect', click: () => contents.openDevTools() });
    }

    if (template.length) {
      Menu.buildFromTemplate(template).popup({ window: mainWindow });
    }
  });
}

app.on('web-contents-created', (_event, contents) => {
  attachContextMenu(contents);
  if (contents.getType() === 'webview') {
    // Defence in depth: the renderer also guards these, but the main process
    // is the authority that cannot be bypassed by page script.
    const upgradeNavigation = (event, url) => {
      const canonical = canonicalHttpUrl(url);
      if (!canonical) { event.preventDefault(); return; }
      if (!httpsOnly || !canonical.startsWith('http:')) return;
      const override = httpOverrides.get(contents.id);
      if (override && canonicalHttpUrl(override.url) === canonical && Date.now() - override.ts < 30000) {
        httpOverrides.delete(contents.id);
        return;
      }
      event.preventDefault();
      const upgraded = httpsUrlOf(canonical);
      if (!upgradeFailures.has(contents.id) || upgradeFailures.get(contents.id).https !== upgraded) {
        upgradeFailures.set(contents.id, { http: canonical, https: upgraded, ts: Date.now(), prompted: false });
      }
      setImmediate(() => {
        if (!contents.isDestroyed()) contents.loadURL(upgraded).catch(() => {});
      });
    };
    contents.on('will-redirect', (event, url) => upgradeNavigation(event, url));
    contents.on('will-navigate', (event, url) => upgradeNavigation(event, url));
    contents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      const failure = upgradeFailures.get(contents.id);
      if (!isMainFrame || errorCode === -3 || !failure || failure.https !== validatedURL) return;
      upgradeFailures.delete(contents.id);
      if (failure.prompted || contents.isDestroyed()) return;
      failure.prompted = true;
      dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'HTTPS is unavailable',
        message: 'The secure version of this site could not be opened.',
        detail: 'Astarix did not downgrade the connection. You can explicitly retry over HTTP. Certificate validation remains enabled.',
        buttons: ['Retry over HTTP', 'Stay on HTTPS'],
        defaultId: 1,
        cancelId: 1,
      }).then(result => {
        if (result.response !== 0 || contents.isDestroyed()) return;
        httpOverrides.set(contents.id, { url: failure.http, ts: Date.now() });
        contents.loadURL(failure.http).catch(() => {});
      }).catch(() => {});
    });
    // Do not clear the pending failure on did-navigate: Chromium can commit an
    // error page before did-fail-load, which would suppress the single prompt.
    contents.on('destroyed', () => {
      httpOverrides.delete(contents.id);
      upgradeFailures.delete(contents.id);
      aiManager.clearConsentTab(contents.id);
    });
    // Keyboard focus lives inside the guest, so host document shortcuts do
    // not see these keys. Forward only the documented browser shortcuts.
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.control || input.isAutoRepeat) return;
      const key = String(input.key || '').toLowerCase();
      let action = '';
      if (key === 'f') action = 'find';
      else if (key === 't') action = input.shift ? 'reopen' : 'newtab';
      else if (key === 'w') action = 'close';
      else if (key === 'l') action = 'omnibox';
      else if (key === 'r') action = 'reload';
      else if (key === 'd') action = 'bookmark';
      if (!action) return;
      event.preventDefault();
      sendHost('browser-shortcut', action);
    });
    return;
  }

  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The chrome window only ever shows our own local UI. Programmatic loads
  // (loadFile) do not emit will-navigate, so blocking every navigation here is
  // safe and prevents a remote page from ever inheriting the preload bridge.
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    const src = params && params.src;
    if (src && !src.startsWith('http://') && !src.startsWith('https://')) {
      event.preventDefault();
      return;
    }
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
    delete webPreferences.allowpopups;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.webviewTag = false;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.navigateOnDragDrop = false;
    webPreferences.enableBlinkFeatures = '';
    webPreferences.experimentalFeatures = false;
  });
  contents.on('did-attach-webview', (_event, guest) => {
    if (!guest || guest.isDestroyed()) return;
    try { guest.setBackgroundThrottling(guest.id !== activeWebContentsId); } catch (_) {}
    const onFavicon = (_favEvent, favicons) => {
      if (!guest || guest.isDestroyed()) return;
      const list = Array.isArray(favicons) ? favicons : [];
      const favicon = list.map(v => validation.sanitizeFavicon(v)).find(Boolean) || '';
      if (!favicon) return;
      sendToRenderer('tab-favicon-updated', { webContentsId: guest.id, favicon });
    };
    guest.on('page-favicon-updated', onFavicon);
    guest.once('destroyed', () => {
      try { guest.removeListener('page-favicon-updated', onFavicon); } catch (_) {}
    });
  });
});

// Only the app's own top-level frame may talk to the main process.
function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const wc = mainWindow.webContents;
  if (event.sender !== wc) return false;
  if (event.senderFrame && event.senderFrame !== wc.mainFrame) return false;
  return true;
}

// Performance mode in Settings decides whether the next launch runs the
// lean profile. Chromium flags can only be set before the app starts, so the
// choice is stored as a marker file and read on the next launch.
ipcMain.on('set-memory-saver', (event, on) => {
  if (!isTrustedSender(event)) return;
  try {
    const file = memorySaverFile();
    if (on) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '1', 'utf8');
    } else {
      fs.rmSync(file, { force: true });
    }
  } catch (_) {}
});

ipcMain.on('set-active-webview', (event, id) => {
  if (!isTrustedSender(event) || !validation.validWebContentsId(id)) return;
  const guest = findGuestById(id);
  if (!guest) return;
  if (id !== activeWebContentsId) aiManager.clearConsentTab(activeWebContentsId);
  activeWebContentsId = id;
  applyGuestThrottling();
});

// ── AI service ────────────────────────────────────────────────
// Every handler is sender-validated. No key, endpoint credential, filesystem
// path or provider response body is ever returned to an untrusted frame.
function aiDenied() { return { ok: false, error: 'Not allowed' }; }

function capAiPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const capped = Object.assign({}, payload);
  capped.requestId = String(capped.requestId || '').slice(0, 40);
  capped.mode = String(capped.mode || '').slice(0, 40);
  capped.consentToken = String(capped.consentToken || '').slice(0, 80);
  if (Array.isArray(capped.messages)) {
    capped.messages = capped.messages.slice(0, 40).map(message => ({
      role: message && message.role,
      content: String((message && message.content) || '').slice(0, 12000),
    }));
  }
  // Page content is never accepted from the renderer. The boolean only lets
  // validation distinguish a request that still needs a consent token.
  if (capped.pageContext && typeof capped.pageContext === 'object' && !Array.isArray(capped.pageContext)) {
    capped.pageContext = { consent: capped.pageContext.consent === true, text: '', url: '' };
  }
  return capped;
}

ipcMain.handle('ai-state', (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.getPublicState();
});

ipcMain.handle('ai-providers', (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.listProviders();
});

ipcMain.handle('ai-configure', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid configuration' };
  return aiManager.configure(payload);
});

ipcMain.handle('ai-set-key', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  const key = String(payload.key || '').slice(0, 512);
  const decision = String(payload.decision || '').slice(0, 20);
  return aiManager.setKey(key, decision);
});

ipcMain.handle('ai-clear-key', (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.clearKey();
});

ipcMain.handle('ai-test', async (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.testConnection();
});

ipcMain.handle('ai-chat', async (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  const request = capAiPayload(payload);
  // Re-extract the page in main so a content change after approval invalidates
  // the disclosure. The renderer never supplies page text or URL here.
  const page = request.consentToken ? await extractActivePage() : { text: '', url: '' };
  return aiManager.chat(request, {
    onChunk: (chunk) => sendHost('ai-chunk', chunk),
    onDone: (done) => sendHost('ai-done', done),
    onError: (error) => sendHost('ai-error', error),
  }, { page: { text: page.text, url: page.url }, tabId: activeWebContentsId });
});

ipcMain.on('ai-cancel', (event, requestId) => {
  if (!isTrustedSender(event)) return;
  aiManager.cancel(String(requestId || '').slice(0, 40));
});

function capConsentRequest(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  return {
    requestId: String(payload.requestId || '').slice(0, 40),
    mode: String(payload.mode || '').slice(0, 40),
    messages: Array.isArray(payload.messages) ? payload.messages.slice(0, 40).map(message => ({
      role: String((message && message.role) || '').slice(0, 20),
      content: String((message && message.content) || '').slice(0, 12000),
    })) : [],
  };
}

const CONSENT_DIALOG_TITLE = 'Share page content with AI provider';

// The renderer may only start this flow. It cannot approve, cannot supply page
// text or URL, and never sees a token unless the main-process dialog is
// answered with the affirmative button by the user.
ipcMain.handle('ai-consent-request', async (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  const request = capConsentRequest(payload);
  const prepared = aiValidation.validateChatPayload({
    requestId: request.requestId,
    mode: request.mode,
    messages: request.messages,
    pageContext: { consent: true, text: '', url: '' },
  });
  if (!prepared.ok) return { ok: false, error: prepared.error };
  const page = await extractActivePage();
  if (!page.text || !String(page.text).trim()) return { ok: false, error: 'No page text was available' };
  const info = aiManager.activePublicInfo();
  const context = aiManager.consentContext(
    request.requestId, request.mode, prepared.value.messages,
    { text: page.text, url: page.url }, page.tabId,
  );
  const begun = aiManager.beginConsent(request.requestId, page.tabId);
  if (!begun.ok) return begun;
  let answer;
  try {
    answer = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: CONSENT_DIALOG_TITLE,
      message: 'Send this page to ' + displayText(info.displayName, 80) + '?',
      detail: 'Provider: ' + displayText(info.displayName, 80)
        + '\nHost: ' + displayText(info.host || 'the configured endpoint', 200)
        + '\nPage: ' + displayText(aiValidation.stripSensitiveUrl(page.url), 300)
        + '\n\nPreview:\n' + displayText(page.text.slice(0, 400), 500)
        + '\n\nFull page text is sent as untrusted data only after you confirm.',
      buttons: ['Send page content', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      astarixConsent: true,
    });
  } catch (_) {
    aiManager.cancelConsent(request.requestId);
    return { ok: false, error: 'Consent dialog could not be shown' };
  }
  if (!answer || answer.response !== 0) {
    aiManager.cancelConsent(request.requestId);
    return { ok: false, error: 'Page sharing was cancelled' };
  }
  return aiManager.approveConsent(context);
});

ipcMain.handle('ai-clear-history', (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  aiManager.cancelAll();
  return { ok: true };
});

function capProviderDefinition(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const text = (value, max) => String(value == null ? '' : value).slice(0, max);
  // Partial updates must not overwrite untouched fields with empty values.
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

function capProviderId(value) { return String(value || '').slice(0, 40); }

ipcMain.handle('ai-provider-list', (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.listProviders();
});

ipcMain.handle('ai-provider-add', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.addProvider(capProviderDefinition(payload));
});

ipcMain.handle('ai-provider-update', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  return aiManager.updateProvider(capProviderId(payload.id), capProviderDefinition(payload.patch));
});

ipcMain.handle('ai-provider-remove', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.removeProvider(capProviderId(id));
});

ipcMain.handle('ai-provider-activate', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.activateProvider(capProviderId(id));
});

ipcMain.handle('ai-provider-default', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.setDefaultProvider(capProviderId(id));
});

ipcMain.handle('ai-provider-duplicate', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.duplicateProvider(capProviderId(id));
});

ipcMain.handle('ai-provider-key', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  return aiManager.setProviderKey(
    capProviderId(payload.id),
    String(payload.key || '').slice(0, 512),
    String(payload.decision || '').slice(0, 20),
  );
});

ipcMain.handle('ai-provider-clear-key', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.clearProviderKey(capProviderId(id));
});

ipcMain.handle('ai-provider-test', async (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.testProvider(capProviderId(id));
});

ipcMain.handle('ai-provider-copy', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.copyProviderConfig(capProviderId(id));
});

ipcMain.handle('ai-models-list', (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  const definition = aiManager.providers.get(capProviderId(id));
  return { ok: true, models: definition ? aiManager.models.list(definition) : [] };
});

ipcMain.handle('ai-models-refresh', async (event, id) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.refreshModels(capProviderId(id));
});

ipcMain.handle('ai-model-add', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  const model = payload.model && typeof payload.model === 'object' ? payload.model : {};
  return aiManager.addModel(capProviderId(payload.id), {
    id: String(model.id || '').slice(0, 120),
    name: String(model.name || '').slice(0, 120),
    contextWindow: model.contextWindow,
    capabilities: model.capabilities,
  });
});
ipcMain.handle('ai-model-update', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  const model = payload.model && typeof payload.model === 'object' ? payload.model : {};
  return aiManager.updateModel(capProviderId(payload.id), String(payload.modelId || '').slice(0, 120), {
    id: String(model.id || '').slice(0, 120),
    name: String(model.name || '').slice(0, 120),
    contextWindow: model.contextWindow,
    capabilities: model.capabilities,
  });
});

ipcMain.handle('ai-model-remove', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  return aiManager.removeModel(capProviderId(payload.id), String(payload.modelId || '').slice(0, 120));
});

ipcMain.handle('ai-model-select', (event, payload) => {
  if (!isTrustedSender(event)) return aiDenied();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Invalid request' };
  return aiManager.selectModel(capProviderId(payload.id), String(payload.modelId || '').slice(0, 120));
});

ipcMain.handle('ai-result-codes', (event) => {
  if (!isTrustedSender(event)) return aiDenied();
  return aiManager.connectionResultCodes();
});

ipcMain.handle('copy-ai-text', (event, text) => {
  if (!isTrustedSender(event)) return { ok: false };
  const value = String(text || '').slice(0, 60000);
  if (!value) return { ok: false };
  try { clipboard.writeText(value); return { ok: true }; } catch (_) { return { ok: false }; }
});

// Page text is extracted by a fixed main-process script. The renderer cannot
// supply page content until the user explicitly confirms the disclosure.
const AI_PAGE_SCRIPT = `(function(){try{var n=document.body.cloneNode(true);var bad=n.querySelectorAll('script,style,noscript,svg,iframe,form,input,textarea,select,button,nav,footer,aside');for(var i=0;i<bad.length;i++){var p=bad[i].parentNode;if(p)p.removeChild(bad[i]);}var t=(n.innerText||n.textContent||'').replace(/\\s+\\n/g,'\\n').replace(/\\n{3,}/g,'\\n\\n');return t.slice(0,24000);}catch(e){return '';}})()`;

// Page text is always read by the main process from the active guest. The
// renderer cannot choose which content is disclosed.
async function extractActivePage() {
  const tabId = activeWebContentsId;
  const guest = findGuestById(tabId);
  if (!guest || guest.isDestroyed()) return { text: '', url: '', tabId };
  const url = guest.getURL();
  if (!/^https?:\/\//i.test(url)) return { text: '', url: '', tabId };
  try {
    const text = await Promise.race([
      guest.executeJavaScript(AI_PAGE_SCRIPT),
      new Promise(resolve => setTimeout(() => resolve(''), 4000)),
    ]);
    return { text: String(text || '').slice(0, 24000), url: validation.publicHttpUrl(url), tabId };
  } catch (_) {
    return { text: '', url: '', tabId };
  }
}

ipcMain.handle('ai-extract-page', async (event) => {
  if (!isTrustedSender(event)) return { text: '', url: '' };
  return extractActivePage();
});

ipcMain.handle('get-session', (event) => {
  if (!isTrustedSender(event)) return sessionStore.emptySession();
  return sessionSnapshot;
});

ipcMain.on('save-session', (event, snapshot) => {
  if (!isTrustedSender(event)) return;
  queueSessionSave(snapshot);
});

ipcMain.handle('save-session-now', (event, snapshot) => {
  if (!isTrustedSender(event)) return { ok: false };
  try {
    if (snapshot !== undefined) queueSessionSave(snapshot);
    return { ok: flushSession() };
  } catch (_) {
    return { ok: false };
  }
});

ipcMain.on('set-https-only', (event, on) => {
  if (!isTrustedSender(event) || typeof on !== 'boolean') return;
  httpsOnly = on;
});

ipcMain.handle('allow-http-once', (event, value) => {
  if (!isTrustedSender(event) || !validation.isHttpUrl(value) || !value.startsWith('http://')) {
    return { ok: false, error: 'Invalid HTTP override' };
  }
  const guest = findActiveGuest();
  if (!guest) return { ok: false, error: 'No active page' };
  httpOverrides.set(guest.id, { url: value, ts: Date.now() });
  return { ok: true };
});

ipcMain.on('set-adblock-config', (event, enabled, sites) => {
  if (!isTrustedSender(event)) return;
  const config = validation.validateAdblockConfig(enabled, sites);
  if (config.error) return;
  adblockEnabled = config.enabled;
  trustedSites = config.trustedSites;
  publishAdblockStats();
});

ipcMain.handle('adblock-status', (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  return {
    enabled: adblockEnabled,
    trustedSites,
    blocked: adblockStats.blocked,
    rules: adblockRules.size,
    source: adblockSource,
    updatedAt: adblockUpdatedAt,
  };
});

ipcMain.handle('update-adblock', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  try {
    const result = await adblock.updateRules(adblockCacheFile());
    adblockRules = result.rules;
    adblockUpdatedAt = result.updatedAt;
    adblockSource = result.source;
    publishAdblockStats();
    return { ok: true, rules: adblockRules.size, updatedAt: adblockUpdatedAt };
  } catch (err) {
    return { error: err.message || 'Could not update filters', rules: adblockRules.size, source: adblockSource };
  }
});

ipcMain.handle('clear-browsing-data', async (event, payload) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  const options = validation.validateClearDataPayload(payload);
  if (options.error) return options;
  const ses = session.defaultSession;
  const errors = [];
  if (options.storages.length) {
    try { await ses.clearStorageData({ storages: options.storages }); }
    catch (err) { errors.push('Website storage: ' + err.message); }
  }
  if (options.clearCache) {
    try { await ses.clearCache(); }
    catch (err) { errors.push('Cache: ' + err.message); }
    try { ses.clearHostResolverCache(); } catch (_) {}
    try { ses.clearAuthCache(); } catch (_) {}
  }
  return { ok: errors.length === 0, errors, storages: options.storages, historyRange: options.historyRange, clearHistory: options.clearHistory };
});

ipcMain.handle('copy-page-url', (event, value) => {
  if (!isTrustedSender(event)) return { ok: false, error: 'Not allowed' };
  const url = validation.publicHttpUrl(value);
  if (!url) return { ok: false, error: 'This page does not have a valid public HTTP(S) address' };
  clipboard.writeText(url);
  return { ok: true };
});

ipcMain.handle('capture-page', async (event, id) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  const guest = findGuestById(id);
  if (!guest) return { error: 'No active page' };
  const captureWithTimeout = (wc, ms) => Promise.race([
    wc.capturePage(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Screenshot capture timed out')), ms)),
  ]);
  try {
    try { guest.setBackgroundThrottling(false); } catch (_) {}
    let image;
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        image = await captureWithTimeout(guest, 10000);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt === 0) await new Promise(r => setTimeout(r, 250));
      }
    }
    if (lastErr) throw lastErr;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Screenshot',
      defaultPath: path.join(customDownloadsDir || app.getPath('pictures'), 'astarix-screenshot.png'),
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (canceled || !filePath) return { canceled: true };
    await fs.promises.writeFile(filePath, image.toPNG());
    return { ok: true };
  } catch (err) {
    return { error: err.message || 'Could not capture the page' };
  } finally {
    try { guest.setBackgroundThrottling(guest.id !== activeWebContentsId); } catch (_) {}
  }
});

ipcMain.handle('read-bookmark-file', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  const picked = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Bookmarks',
    properties: ['openFile'],
    filters: [
      { name: 'Chromium bookmarks', extensions: ['html', 'htm'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (picked.canceled || !picked.filePaths.length) return { canceled: true };
  try {
    const file = picked.filePaths[0];
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) return { error: 'Bookmark file is too large' };
    const text = (await fs.promises.readFile(file, 'utf8')).slice(0, 5 * 1024 * 1024);
    const checked = bookmarkFormat.validateBookmarkFile(text);
    if (checked.error) return checked;
    return { text };
  } catch (err) {
    return { error: err.message || 'Could not read the bookmark file' };
  }
});

ipcMain.handle('write-bookmark-file', async (event, text) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  if (typeof text !== 'string' || text.length > 5 * 1024 * 1024) return { error: 'Invalid bookmark export' };
  const picked = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Bookmarks',
    defaultPath: path.join(customDownloadsDir || app.getPath('documents'), 'astarix-bookmarks.html'),
    filters: [{ name: 'Chromium bookmarks', extensions: ['html'] }],
  });
  if (picked.canceled || !picked.filePath) return { canceled: true };
  try {
    await fs.promises.writeFile(picked.filePath, text, 'utf8');
    return { ok: true };
  } catch (err) {
    return { error: err.message || 'Could not write the bookmark file' };
  }
});

ipcMain.handle('check-update', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  try {
    return await updateManager.check();
  } catch (err) {
    return { error: err.message || 'Could not check for updates' };
  }
});

ipcMain.handle('update-download', async (event, info) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  try {
    const result = await updateManager.download(info, (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('update-download-progress', p);
    });
    return result;
  } catch (err) {
    return { error: err.message || 'Update download failed' };
  }
});

ipcMain.handle('update-cancel', async (event) => {
  if (!isTrustedSender(event)) return { ok: false };
  return { ok: updateManager.cancel() };
});

ipcMain.handle('update-apply', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  try { return await updateManager.apply(); }
  catch (err) { return { error: err.message || 'Could not apply update' }; }
});

ipcMain.handle('open-release', async (event, value) => {
  if (!isTrustedSender(event)) return { ok: false, error: 'Not allowed' };
  const url = validation.validateReleaseUrl(value);
  if (!url) return { ok: false, error: 'Invalid release link' };
  try {
    await shell.openExternal(url);
    return { ok: true };
  } catch (_) {
    return { ok: false, error: 'Could not open the release page' };
  }
});

ipcMain.handle('account-state', async (event) => {
  if (!isTrustedSender(event)) return { signedIn: false, error: 'Not allowed' };
  return accountManager ? accountManager.publicState() : { signedIn: false, provider: '', profile: null };
});

ipcMain.handle('account-sign-in-google', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  if (!accountManager) return { error: 'Account manager unavailable' };
  try { return await accountManager.signInGoogle(); }
  catch (err) { return { error: err.message || 'Sign-in failed' }; }
});

ipcMain.handle('account-sign-out', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  if (!accountManager) return { error: 'Account manager unavailable' };
  try { return await accountManager.signOut(); }
  catch (err) { return { error: err.message || 'Sign-out failed' }; }
});

ipcMain.handle('performance-metrics', (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  const metrics = app.getAppMetrics();
  let memoryMB = 0;
  let privateMB = 0;
  let cpuPercent = 0;
  for (const metric of metrics) {
    const memory = metric.memory || {};
    // Electron reports ProcessMetric memory values in Kilobytes.
    memoryMB += (Number(memory.workingSetSize) || 0) / 1024;
    privateMB += (Number(memory.privateBytes) || 0) / 1024;
    cpuPercent += Number(metric.cpu && metric.cpu.percentCPUUsage) || 0;
  }
  return {
    memoryMB: Math.round(memoryMB * 10) / 10,
    privateMB: Math.round(privateMB * 10) / 10,
    cpuPercent: Math.round(cpuPercent * 10) / 10,
    processes: metrics.length,
    version: app.getVersion(),
  };
});

ipcMain.on('minimize', (event) => { if (isTrustedSender(event)) mainWindow?.minimize(); });
ipcMain.on('maximize', (event) => {
  if (!isTrustedSender(event)) return;
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.on('toggle-fullscreen', (event) => {
  if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
});
ipcMain.handle('close', async (event) => {
  if (!isTrustedSender(event) || closing) return false;
  closing = true;
  try {
    await mainWindow.webContents.executeJavaScript('window.Astarix && window.Astarix.app && window.Astarix.app.prepareClose ? window.Astarix.app.prepareClose() : false');
  } catch (_) {}
  flushSession();
  mainWindow.close();
  return true;
});
ipcMain.handle('isMaximized', (event) => (isTrustedSender(event) ? !!mainWindow?.isMaximized() : false));
function sanitizeFilename(name) {
  let n = path.basename(String(name || 'download'));
  n = n.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_');
  // Windows strips trailing dots and spaces, which can turn a harmless name
  // into a reserved device name (e.g. "CON " -> "CON").
  n = n.replace(/[. ]+$/, '');
  n = n.replace(/^[. ]+/, '');
  if (!n) n = 'download';
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
  if (reserved.test(n)) n = '_' + n;
  if (n.length > 100) n = n.slice(0, 100);
  return n;
}

function uniqueDownloadPath(dir, filename) {
  const parsed = path.parse(filename);
  let candidate = path.join(dir, filename);
  let index = 1;
  while (fs.existsSync(candidate) && index < 1000) {
    candidate = path.join(dir, parsed.name + ' (' + index + ')' + parsed.ext);
    index++;
  }
  return candidate;
}

ipcMain.on('set-downloads-folder', (event, dir) => {
  if (!isTrustedSender(event)) return;
  if (typeof dir !== 'string') return;
  const t = dir.trim();
  // An empty value is a legitimate reset to the OS downloads folder.
  if (!t) { customDownloadsDir = ''; return; }
  if (t.length > 260 || t.includes('\0') || !path.isAbsolute(t)) return;
  // This string is only ever used as a native dialog defaultPath, but an
  // attacker-controlled non-directory would still be a social-engineering
  // vector, so require a real, writable directory.
  try {
    if (!fs.statSync(t).isDirectory()) return;
    fs.accessSync(t, fs.constants.W_OK);
  } catch (_) { return; }
  customDownloadsDir = path.normalize(t);
});

ipcMain.on('open-webview-devtools', (event) => {
  if (!isTrustedSender(event)) return;
  const guest = findActiveGuest();
  if (guest) guest.openDevTools();
});

ipcMain.handle('load-extension', async (event) => {
  if (!isTrustedSender(event)) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Select Extension Folder',
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const extPath = result.filePaths[0];
  try {
    const manifestPath = path.join(extPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return { error: 'No manifest.json found' };
    const stat = fs.statSync(manifestPath);
    if (stat.size > 100000) return { error: 'manifest.json too large' };
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    // Shared screening: identical rules for local folders and store installs.
    // Folder loader follows the same tiers as the store.
    const screened = screenManifest(manifest);
    if (!screened.ok) return { error: screened.error, reason: screened.reason };
    if (screened.needsConsent) {
      const approved = await askInstallConsent(screened.consent);
      if (!approved) return { canceled: true };
    }

    const name = typeof manifest.name === 'string' ? manifest.name.slice(0, 100) : 'Unnamed Extension';
    await session.defaultSession.loadExtension(extPath);
    return { name: (typeof manifest.name === 'string' ? manifest.name : 'Unnamed Extension'), path: extPath };
  } catch (err) {
    return { error: err.message };
  }
});

// ── Chrome Web Store ─────────────────────────────────────────
// Installs are serialised: clicking Install twice, or installing while the
// startup restore is still running, can no longer make two writes race over
// the same folder (which surfaced as "EEXIST: ... mkdir ...").
let installQueue = Promise.resolve();
function enqueueInstall(task) {
  const next = installQueue.then(task, task);
  // Keep the chain alive even when a task rejects.
  installQueue = next.then(() => {}, () => {});
  return next;
}

// Electron assigns its own extension id (derived from the manifest key or
// the path), so the id we get back is the one that must be used to unload it.
// Storing the store id here would make removal silently do nothing.
async function unloadExtension(record) {
  if (!record || !record.extId) return;
  try {
    if (session.defaultSession.getExtension(record.extId)) {
      await session.defaultSession.removeExtension(record.extId);
    }
  } catch (_) {}
}

// Shows what an extension wants and waits for an explicit yes.
function displayText(value, max) {
  const s = String(value == null ? '' : value).replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '\u2026' : s;
}

async function askInstallConsent(consent) {
  if (!consent) return true;
  const lines = [];
  if (consent.mv3) {
    lines.push('This extension uses Manifest V3. Electron support may be limited for some MV3/service-worker extensions.');
    lines.push('');
  }
  if (consent.hosts && consent.hosts.length) {
    const hosts = (consent.hosts || []).map(h => displayText(h, 80));
    lines.push('It asks to work on EVERY website (' + hosts.join(', ') + ').');
    lines.push('');
  }
  if (consent.notable && consent.notable.length) {
    const notable = (consent.notable || []).map(p => displayText(p, 40));
    lines.push('It also asks for: ' + notable.join(', ') + '.');
    lines.push('');
  }
  if (consent.localFile) {
    lines.push('This package was chosen from your computer. Its publisher signature is NOT verified; install only files you trust.');
    lines.push('');
  }
  lines.push('Install it anyway?');

  const res = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Install', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Extension permissions',
    message: '"' + displayText(consent.name, 80) + '" wants broad access',
    detail: lines.join('\n'),
  });
  return res.response === 0;
}

// Completes an install once the user has approved it.
async function finishStoreInstall(id, crxBuf, allowBroad) {
  await unloadExtension(storeInstalled.find(e => e.id === id));
  const result = storeClient.installFromCrx(id, crxBuf, storeRootDir, { allowBroadHost: allowBroad });
  if (result.error) return { error: result.error, reason: result.reason };
  if (result.needsConsent) return { needsConsent: true, consent: result.consent };

  try {
    const loaded = await session.defaultSession.loadExtension(result.path);
    rememberExtension(id, result, loaded);
  } catch (err) {
    try { fs.rmSync(result.path, { recursive: true, force: true }); } catch (_) {}
    return { error: 'The extension could not be loaded: ' + err.message };
  }
  return { id, name: result.name, version: result.version, installed: storeList() };
}

function rememberExtension(id, info, loaded) {
  storeInstalled = storeInstalled.filter(e => e.id !== id);
  storeInstalled.push({
    id,
    name: info.name,
    version: info.version,
    path: info.path,
    extId: loaded && loaded.id ? loaded.id : '',
    permissions: info.permissions || [],
    hosts: info.hosts || [],
  });
  persistStoreList();
}


function storeListFile() {
  return path.join(app.getPath('userData'), 'store-extensions.json');
}

// Persisted as a plain list of records; anything unexpected is dropped so a
// corrupted file can never stop the app from starting.
function persistStoreList() {
  try {
    const clean = storeInstalled
      .filter(e => e && typeof e.id === 'string' && storeClient.isValidExtensionId(e.id))
      .map(e => ({
        id: e.id, name: String(e.name || '').slice(0, 100),
        version: String(e.version || '').slice(0, 20),
        path: String(e.path || '').slice(0, 400),
        permissions: Array.isArray(e.permissions) ? e.permissions.slice(0, 30).map(p => String(p).slice(0, 40)) : [],
        hosts: Array.isArray(e.hosts) ? e.hosts.slice(0, 30).map(p => String(p).slice(0, 120)) : [],
      }));
    fs.writeFileSync(storeListFile(), JSON.stringify(clean), 'utf8');
  } catch (_) {}
}

function loadStoreList() {
  try {
    const raw = JSON.parse(fs.readFileSync(storeListFile(), 'utf8'));
    if (!Array.isArray(raw)) return [];
    const root = path.resolve(storeRootDir) + path.sep;
    return raw.filter(e => {
      if (!e || !storeClient.isValidExtensionId(e.id)) return false;
      if (typeof e.path !== 'string') return false;
        // The recorded path must live inside our managed folder, and it must
        // be exactly the folder for that id - otherwise a tampered record
        // could point one extension at another directory, or at a leftover
        // .staging- folder from an interrupted install.
        if (!path.resolve(e.path).startsWith(root)) return false;
        return path.resolve(e.path) === path.resolve(path.join(storeRootDir, e.id));
    }).slice(0, 20);
  } catch (_) { return []; }
}

// Re-load previously installed store extensions at startup, re-screening
// each one first so a tampered-on-disk extension cannot slip in.
async function restoreStoreExtensions() {
  const saved = loadStoreList();
  const restored = [];
  for (const record of saved) {
    try {
      const manifest = storeClient.readManifest(record.path);
      const screened = screenManifest(manifest);
      if (!screened.ok) continue;
      const loaded = await session.defaultSession.loadExtension(record.path);
      restored.push(Object.assign({}, record, { extId: loaded && loaded.id ? loaded.id : record.extId }));
    } catch (_) {}
  }
  storeInstalled = restored;
}


// The renderer may only ever pass an extension ID (or a Web Store URL
// containing one). It can never supply a URL, so this endpoint cannot be
// abused to fetch arbitrary hosts.

function storeList() {
  return storeInstalled.map(e => ({
    id: e.id,
    name: e.name,
    version: e.version,
    permissions: (e.permissions || []).slice(0, 20),
    hosts: (e.hosts || []).slice(0, 20),
  }));
}

ipcMain.handle('store-install', async (event, input) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };

  const id = storeClient.extractId(input);
  if (!id) return { error: 'That does not look like a Chrome Web Store extension ID or link.' };

  return enqueueInstall(async () => {
    let crxBuf;
    try {
      crxBuf = await storeClient.downloadCrx(id);
    } catch (err) {
      return { error: err.message };
    }

    // First pass: unpack + screen. Nothing is loaded until it passes.
    let probe = storeClient.installFromCrx(id, crxBuf, storeRootDir);
    if (probe.error) return { error: probe.error, reason: probe.reason };
    if (probe.needsConsent) {
      const approved = await askInstallConsent(probe.consent);
      if (!approved) return { canceled: true };
    }
    return finishStoreInstall(id, crxBuf, true);
  });
});

ipcMain.handle('store-remove', async (event, id) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };
  if (!storeClient.isValidExtensionId(id)) return { error: 'Invalid extension ID' };

  return enqueueInstall(async () => {
    const record = storeInstalled.find(e => e.id === id);
    if (!record) return { removed: false, installed: storeList() };

    // Electron keeps the extension registered until it is removed, and it
    // must be addressed by the id Electron assigned (not the store id).
    await unloadExtension(record);

    // Only ever delete inside our own managed folder.
    const target = path.join(storeRootDir, id);
    if (path.resolve(target).startsWith(path.resolve(storeRootDir) + path.sep)) {
      try { fs.rmSync(target, { recursive: true, force: true }); } catch (_) {}
    }

    storeInstalled = storeInstalled.filter(e => e.id !== id);
    persistStoreList();
    return { removed: true, installed: storeList() };
  });
});

ipcMain.handle('store-install-file', async (event) => {
  if (!isTrustedSender(event)) return { error: 'Not allowed' };

  return enqueueInstall(async () => {
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: 'Select a .crx extension file',
      properties: ['openFile'],
      filters: [{ name: 'Chrome extension', extensions: ['crx'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };

    const filePath = picked.filePaths[0];
    let buf;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 120 * 1024 * 1024) return { error: 'That file is too large to be an extension package' };
      buf = fs.readFileSync(filePath);
    } catch (err) {
      return { error: 'Could not read that file: ' + err.message };
    }

    // Derive a stable, valid id from the file name so the install path and the
    // bookkeeping stay consistent. Never taken from the file contents.
    const base = path.basename(filePath).replace(/\.crx$/i, '').toLowerCase();
    const letters = base.replace(/[^a-p]/g, '');
    let id = letters.slice(0, 32);
    while (id.length < 32) id += 'a';
    if (letters.length === 0) id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    const probe = storeClient.installFromCrx(id, buf, storeRootDir);
    if (probe.error) return { error: probe.error, reason: probe.reason };
    // A locally supplied CRX has no verified publisher. Always show a consent
    // dialog, even when the manifest asks for no notable permission.
    const consent = Object.assign({}, probe.consent || {}, {
      name: probe.consent && probe.consent.name ? probe.consent.name : path.basename(filePath, '.crx'),
      localFile: true,
    });
    if (!(await askInstallConsent(consent))) return { canceled: true };
    return finishStoreInstall(id, buf, true);
  });
});

ipcMain.handle('store-list', (event) => {
  if (!isTrustedSender(event)) return [];
  return storeList();
});

app.whenReady().then(() => {
  accountManager = new AccountManager(app.getPath('userData'));
  sessionSnapshot = sessionStore.loadSession(sessionFile());
  const loadedRules = adblock.loadRules(adblockCacheFile());
  adblockRules = loadedRules.rules;
  adblockUpdatedAt = loadedRules.updatedAt;
  adblockSource = loadedRules.source;
  session.defaultSession.setSpellCheckerEnabled(false);

  // Default-deny. A deny-list would silently grant any permission a future
  // Chromium update introduces, so only the handful of harmless ones pass.
  const ALLOWED_PERMISSIONS = new Set([
    'fullscreen',
    'clipboard-sanitized-write',
    'clipboard-write',
    'mediaKeySystem',
    'idle-detection',
  ]);
  const CONDITIONAL_PERMISSIONS = new Set([
    'publickey-credentials-get',
    'publickey-credentials-create',
  ]);
  const isAllowed = (permission, requestingUrl) => {
    if (ALLOWED_PERMISSIONS.has(permission)) return true;
    if (CONDITIONAL_PERMISSIONS.has(permission)) {
      try {
        const u = new URL(String(requestingUrl || ''));
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch (_) { return false; }
    }
    return false;
  };

  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = details && details.requestingUrl ? details.requestingUrl : (wc && !wc.isDestroyed() ? wc.getURL() : '');
    callback(isAllowed(permission, url));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => isAllowed(permission, requestingOrigin));

  session.defaultSession.on('will-download', async (e, item) => {
    let savePath = null;

    // Use the pre-approved path only when it belongs to THIS download and is
    // still fresh. Otherwise the user is asked, so an unrelated download can
    // never be silently redirected into the chosen file.
    const p = pendingSave;
    if (p) {
      pendingSave = null;
      if (Date.now() - p.ts < 30000 && item.getURL() === p.url) savePath = p.path;
    }
    if (!savePath) {
      const safeName = sanitizeFilename(item.getFilename());
      const dir = customDownloadsDir || app.getPath('downloads');
      const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
        title: 'Save File',
        defaultPath: uniqueDownloadPath(dir, safeName),
      });
      if (canceled || !filePath) { e.preventDefault(); return; }
      savePath = filePath;
    }

    item.setSavePath(savePath);

    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    const id = 'dl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const filename = sanitizeFilename(item.getFilename());
    const url = String(item.getURL() || '').slice(0, 2000);
    const record = { id, filename, url, savePath, startedAt: Date.now() };
    activeDownloads.set(id, { item, record });

    const snapshot = () => {
      if (win.isDestroyed() || !activeDownloads.has(id)) return;
      let received = 0, total = 0, paused = false, canResume = false;
      try { received = item.getReceivedBytes(); total = item.getTotalBytes(); } catch (_) {}
      try { paused = item.isPaused(); canResume = item.canResume(); } catch (_) {}
      win.webContents.send('download-progress', {
        id,
        filename,
        received: Number(received) || 0,
        total: Number(total) || 0,
        paused: !!paused,
        canResume: !!canResume,
      });
    };
    let lastProgress = 0;
    item.on('updated', () => {
      const now = Date.now();
      if (now - lastProgress < 200) return;
      lastProgress = now;
      snapshot();
    });
    item.on('done', (_event, state) => {
      activeDownloads.delete(id);
      if (state === 'completed') {
        completedDownloads.set(id, record);
        if (completedDownloads.size > 50) completedDownloads.delete(completedDownloads.keys().next().value);
      }
      if (win.isDestroyed()) return;
      win.webContents.send('download-done', {
        id,
        filename,
        completed: state === 'completed',
        state,
      });
    });
    win.webContents.send('download-start', { id, filename, url });
    snapshot();
  });

  ipcMain.handle('download-action', async (event, action, id) => {
    if (!isTrustedSender(event)) return { error: 'Not allowed' };
    const checked = validation.validateDownloadAction(action, id);
    if (checked.error) return checked;
    const active = activeDownloads.get(id);
    const completed = completedDownloads.get(id);
    try {
      if (action === 'reveal') {
        const savePath = active ? active.record.savePath : completed && completed.savePath;
        if (!savePath) return { error: 'That download is no longer available' };
        shell.showItemInFolder(savePath);
        return { ok: true };
      }
      if (action === 'open') {
        if (!completed || !completed.savePath) return { error: 'Only completed downloads can be opened' };
        const error = await shell.openPath(completed.savePath);
        if (error) return { error };
        return { ok: true };
      }
      if (!active) return { error: 'That download is no longer active' };
      if (action === 'pause') active.item.pause();
      else if (action === 'resume') active.item.resume();
      else if (action === 'cancel') active.item.cancel();
      return { ok: true };
    } catch (err) {
      return { error: err.message || 'The download action failed' };
    }
  });

  restoreStoreExtensions()
    .catch(() => { storeInstalled = []; })
    .finally(() => createWindow());
});

app.on('before-quit', () => { aiManager.cancelAll(); flushSession(); });
app.on('render-process-gone', () => flushSession());
app.on('window-all-closed', () => {
  flushSession();
  if (process.platform !== 'darwin') app.quit();
});
