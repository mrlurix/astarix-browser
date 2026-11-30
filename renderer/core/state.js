// ─────────────────────────────────────────────────────────────
// State layer — the single source of truth. Every feature reads
// and writes through here (RN/Redux pattern), so behaviour is
// consistent and modules stay independent.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  const C = A.config;
  const bookmarkFormat = window.AstarixBookmarkFormat;
  const HISTORY_KEY = 'astarix-history-v1';

  function sanitizeHistoryEntry(item) {
    if (!item || typeof item !== 'object') return null;
    const url = typeof item.url === 'string' ? item.url.slice(0, C.LIMITS.MAX_URL) : '';
    if (!C.isValidHttpUrl(url)) return null;
    if (url === 'about:blank' || url.startsWith('chrome-devtools')) return null;
    const title = (typeof item.title === 'string' && item.title ? item.title : url).slice(0, C.LIMITS.MAX_TITLE);
    const time = Number.isFinite(item.time) ? Math.max(0, Math.floor(item.time)) : Date.now();
    const favicon = C.sanitizeFavicon ? C.sanitizeFavicon(item.favicon) : '';
    const entry = { url, title, time };
    if (favicon) entry.favicon = favicon;
    return entry;
  }

  function loadHistory() {
    const list = C.readStoredArray(HISTORY_KEY, sanitizeHistoryEntry, C.LIMITS.MAX_HISTORY);
    return Array.isArray(list) ? list.map(sanitizeHistoryEntry).filter(Boolean).slice(0, C.LIMITS.MAX_HISTORY) : [];
  }

  function persistHistory(history) {
    const safe = (Array.isArray(history) ? history : []).map(sanitizeHistoryEntry).filter(Boolean).slice(0, C.LIMITS.MAX_HISTORY);
    C.writeStored(HISTORY_KEY, safe);
  }

  const store = A.store.createStore({
    tabs: [],
    activeTabId: null,
    tabCounter: 0,
    recentlyClosed: [],
    history: loadHistory(),
    downloads: C.readStoredArray('astarix-downloads',
      d => d && typeof d.id === 'string' && typeof d.filename === 'string', C.LIMITS.MAX_DOWNLOADS)
      .map(d => {
        const completed = d.state === 'completed';
        return {
          ...d,
          // A restored record has no live item and no verified file path.
          // Anything that was progressing or paused is now genuinely
          // interrupted; completed entries are metadata-only.
          completed,
          available: false,
          metadataOnly: completed,
          active: false,
          paused: false,
          canResume: false,
          state: completed ? 'completed' : 'interrupted',
        };
      }),
    bookmarks: bookmarkFormat.normalizeBookmarks(C.readStoredArray('astarix-bookmarks',
      b => b && C.isValidHttpUrl(b.url), C.LIMITS.MAX_BOOKMARKS), C.LIMITS.MAX_BOOKMARKS),
    storeExtensions: [],
    extensions: C.readStoredArray('astarix-extensions',
      e => e && typeof e.name === 'string' && typeof e.path === 'string', C.LIMITS.MAX_EXTENSIONS),
    settings: C.sanitizeSettings(C.safeParseJSON(localStorage.getItem('astarix-settings'), {})),
    engine: 'google',
    zoom: 1.0,
    suggestionIdx: -1,
    adblockStats: { blocked: 0, rules: 0, enabled: true, source: 'builtin', updatedAt: 0 },
  });

  // Seed engine + zoom from validated settings.
  const s0 = store.get().settings;
  store.set({ engine: s0.engine, zoom: s0.zoom });

  // ── Persistence ────────────────────────────────────────────
  function persistSettings() {
    C.writeStored('astarix-settings', store.get().settings);
  }
  function persistBookmarks() {
    C.writeStored('astarix-bookmarks', bookmarkFormat.normalizeBookmarks(store.get().bookmarks, C.LIMITS.MAX_BOOKMARKS));
  }
  function persistDownloads() {
    const safe = store.get().downloads.slice(0, C.LIMITS.MAX_DOWNLOADS).map(d => ({
      id: d.id, filename: d.filename, url: d.url,
      received: d.received || 0, total: d.total || 0,
      state: d.state || (d.completed ? 'completed' : 'interrupted'),
      time: d.time || Date.now(),
    }));
    C.writeStored('astarix-downloads', safe);
  }
  function persistExtensions() {
    C.writeStored('astarix-extensions', store.get().extensions.slice(0, C.LIMITS.MAX_EXTENSIONS));
  }

  // ── Engine + zoom ──────────────────────────────────────────
  function setEngine(key) {
    if (!C.hasEngine(key)) return;
    store.set({ engine: key });
    localStorage.setItem('astarix-engine', key);
    const eng = C.SEARCH_ENGINES[key];
    A.dom.engineIndicators.forEach(el => { el.textContent = eng.icon; });
  }
  function cycleEngine() {
    const keys = C.ENGINE_KEYS;
    const idx = keys.indexOf(store.get().engine);
    // Persist through settings: a later updateSettings() must not restore the
    // previous engine from stale stored settings.
    updateSettings({ engine: keys[(idx + 1) % keys.length] });
  }

  function setZoom(z) {
    if (typeof z !== 'number' || !isFinite(z)) z = 1.0;
    z = Math.min(C.LIMITS.ZOOM_MAX, Math.max(C.LIMITS.ZOOM_MIN, z));
    store.set({ zoom: z });
    A.applyZoom();
  }
  function zoomBy(delta) {
    const st = store.get();
    setZoom(delta > 0 ? Math.min(st.zoom + 0.1, C.LIMITS.ZOOM_MAX)
                      : Math.max(st.zoom - 0.1, C.LIMITS.ZOOM_MIN));
  }

  // ── Tabs ───────────────────────────────────────────────────
  function currentTab() {
    const st = store.get();
    return st.tabs.find(t => t.id === st.activeTabId) || null;
  }

  function notifyActiveWebview() {
    try {
      const id = A.dom.webview && A.dom.webview.getWebContentsId();
      if (Number.isSafeInteger(id) && id > 0 && window.electronAPI?.setActiveWebview) {
        window.electronAPI.setActiveWebview(id);
      }
    } catch (_) {}
  }

  function createTab(url) {
    const st = store.get();
    if (st.tabs.length >= C.LIMITS.MAX_TABS) {
      if (A.ui && A.ui.toast) A.ui.toast('Maximum number of tabs reached', 'error');
      // Never hand back the active tab: callers would navigate it to the new
      // URL and silently destroy the user's current page.
      return null;
    }
    const id = ++store.get().tabCounter;
    const tab = { id, url: '', title: 'New Tab' };
    store.set({ tabCounter: id });
    store.set({ tabs: store.get().tabs.concat(tab) });
    activateTab(id);
    if (url) navigate(url, id);
    else focusNtpSearch();
    return id;
  }

  function restoreSession(snapshot) {
    if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.tabs)) return 0;
    const ids = new Set();
    const tabs = [];
    let counter = 0;
    for (const item of snapshot.tabs.slice(0, C.LIMITS.MAX_TABS)) {
      if (!item || !Number.isSafeInteger(item.id) || item.id < 1 || item.id > 1000000 || ids.has(item.id)) continue;
      if (typeof item.url !== 'string' || item.url.length > C.LIMITS.MAX_URL) continue;
      if (item.url && !C.isValidHttpUrl(item.url)) continue;
      ids.add(item.id);
      counter = Math.max(counter, item.id);
      tabs.push({
        id: item.id,
        url: item.url,
        title: typeof item.title === 'string' ? item.title.slice(0, C.LIMITS.MAX_TITLE) : (item.url || 'New Tab'),
        pinned: item.pinned === true && tabs.filter(t => t.pinned).length < C.LIMITS.MAX_PINNED,
      });
    }
    if (!tabs.length) return 0;
    // Boot awaits IPC before restoring. If the user (or an open-url event)
    // already created a tab during that window, never overwrite their work.
    if (store.get().tabs.length) return 0;
    if (A.tabpool && A.tabpool.enabled()) A.tabpool.releaseAll();
    const activeTabId = ids.has(snapshot.activeTabId) ? snapshot.activeTabId : tabs[0].id;
    store.set({ tabs, activeTabId, tabCounter: Math.max(counter, store.get().tabCounter) });
    activateTab(activeTabId);
    return tabs.length;
  }

  function sessionSnapshot() {
    const st = store.get();
    return {
      version: 1,
      activeTabId: st.activeTabId,
      tabs: st.tabs.map(t => ({ id: t.id, url: t.url || '', title: t.title || 'New Tab', pinned: !!t.pinned })),
    };
  }

  function activateTab(tabId) {
    const tab = store.get().tabs.find(t => t.id === tabId);
    if (!tab) return;
    store.set({ activeTabId: tabId });
    A.dom.ntp.classList.remove('active');
    if (tab.url) {
      const pooled = !!(A.tabpool && A.tabpool.enabled() && A.tabpool.activate(tab));
      if (!pooled) {
        A.dom.baseWebview.classList.remove('active');
        A.dom.webview.classList.add('active');
        loadWebview(tab.url);
      }
      A.dom.omnibox.value = tab.url;
      updateBookmarkBtn(tab.url);
      notifyActiveWebview();
    } else {
      unloadWebview();
      // A pooled guest must not keep receiving host-side navigation.
      A.activeWebview = null;
      A.dom.webview.classList.remove('active');
      A.dom.baseWebview.classList.remove('active');
      A.dom.ntp.classList.add('active');
      A.dom.omnibox.value = '';
      A.dom.ntpSearch.value = '';
      focusNtpSearch();
      updateBookmarkBtn('');
    }
  }

  function releaseTab(tabId) {
    if (A.tabpool) A.tabpool.release(tabId);
  }

  function closeTab(tabId) {
    const st = store.get();
    const idx = st.tabs.findIndex(t => t.id === tabId);
    if (idx === -1) return;
    const closed = st.tabs[idx];
    const tabs = st.tabs.filter(t => t.id !== tabId);
    const recentlyClosed = [{ url: closed.url, title: closed.title }].concat(store.get().recentlyClosed).slice(0, 10);
    store.set({ tabs, recentlyClosed });
    releaseTab(tabId);
    const el = document.querySelector(`.tab[data-tab-id="${tabId}"]`);
    if (el) el.remove();
    if (tabs.length === 0) {
      store.set({ activeTabId: null });
      unloadWebview();
      A.activeWebview = null;
      A.dom.webview.classList.remove('active');
      A.dom.baseWebview.classList.remove('active');
      A.dom.ntp.classList.add('active');
      A.dom.omnibox.value = '';
      return;
    }
    if (tabId === st.activeTabId) {
      activateTab(tabs[Math.min(idx, tabs.length - 1)].id);
    }
  }

  function setPinned(tabId, pinned) {
    const st = store.get();
    if (pinned && st.tabs.filter(t => t.pinned).length >= C.LIMITS.MAX_PINNED) return false;
    if (!st.tabs.some(t => t.id === tabId)) return false;
    store.set({ tabs: st.tabs.map(t => (t.id === tabId ? Object.assign({}, t, { pinned: !!pinned }) : t)) });
    return true;
  }

  function closeOtherTabs(tabId) {
    const st = store.get();
    if (!st.tabs.some(t => t.id === tabId)) return;
    const keep = st.tabs.filter(t => t.id === tabId || t.pinned);
    st.tabs.filter(t => !keep.includes(t)).forEach(t => releaseTab(t.id));
    const activeTabId = keep.some(t => t.id === st.activeTabId) ? st.activeTabId : tabId;
    store.set({ tabs: keep, activeTabId });
    activateTab(activeTabId);
  }

  // The tab bar renders pinned tabs first. "Close tabs to the right" must use
  // that same visual order, not the underlying array order.
  function visibleTabs() {
    return store.get().tabs.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  }

  function closeTabsToTheRight(tabId) {
    const st = store.get();
    const ordered = visibleTabs();
    const idx = ordered.findIndex(t => t.id === tabId);
    if (idx === -1) return;
    const keep = ordered.filter((t, i) => i <= idx || t.pinned);
    st.tabs.filter(t => !keep.includes(t)).forEach(t => releaseTab(t.id));
    const activeTabId = keep.some(t => t.id === st.activeTabId) ? st.activeTabId : keep[0].id;
    store.set({ tabs: keep, activeTabId });
    activateTab(activeTabId);
  }

  function duplicateTab(tabId) {
    const tab = store.get().tabs.find(t => t.id === tabId);
    if (!tab || !tab.url) return null;
    return createTab(tab.url);
  }

  function restoreRecentlyClosed() {
    const st = store.get();
    if (!st.recentlyClosed.length) return null;
    const item = st.recentlyClosed[0];
    store.set({ recentlyClosed: st.recentlyClosed.slice(1) });
    return createTab(item.url || '');
  }

  function loadWebview(url) {
    const st = store.get();
    if (A.tabpool && A.tabpool.enabled() && st.activeTabId) A.tabpool.noteNavigation(st.activeTabId, url);
    // The base guest is always the destination. A.dom.webview may point at a
    // pooled, hidden guest; using it here used to navigate the wrong tab.
    const el = A.dom.baseWebview;
    try {
      const pending = el.loadURL(url);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (_) {
      try { el.src = url; } catch (_) {}
    }
  }

  // Drop the live page and park the guest on about:blank so the previous
  // site releases its renderer memory. Cheap: it is a single about:blank
  // load and the URL is already stored on the tab.
  function unloadWebview() {
    if (A.tabpool && A.tabpool.enabled()) {
      A.tabpool.hideAll();
      // A pooled guest owns the visible page now; release the base guest so
      // its renderer memory can actually be reclaimed.
      A.activeWebview = null;
    }
    // Always stop first: a pending navigation on about:blank can otherwise
    // continue in the background after the tab was closed.
    try { A.dom.baseWebview.stop(); } catch (_) {}
    try {
      const current = A.dom.baseWebview.getURL();
      if (current === 'about:blank' || current === '') return;
    } catch (_) {}
    try {
      const pending = A.dom.baseWebview.loadURL('about:blank');
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (_) {}
  }

  function focusNtpSearch() {
    try { A.dom.ntpSearch.focus(); } catch (_) {}
  }

  // ── Navigation ─────────────────────────────────────────────
  function upgradeUrl(url) {
    return store.get().settings.httpsOnly ? C.upgradeToHttps(url) : url;
  }

  function navigate(input, tabId, options) {
    const st = store.get();
    const tab = st.tabs.find(t => t.id === tabId);
    if (!tab) return;
    if (typeof input !== 'string' || !input.length || input.length > C.LIMITS.MAX_URL) return;
    const rawUrl = C.buildUrl(input, st.engine);
    if (!C.isValidHttpUrl(rawUrl)) return;
    const opts = options || {};
    // The main process is the only authority that upgrades HTTP and owns the
    // failure prompt. Loading the original URL lets onBeforeRequest cover
    // programmatic loadURL, history and reload as well as link clicks.
    const url = rawUrl;
    const safeTitle = input.slice(0, C.LIMITS.MAX_TITLE);
    const patch = { url, title: safeTitle };
    patch.httpCandidate = (!opts.allowInsecure && st.settings.httpsOnly && /^http:/i.test(rawUrl)) ? rawUrl : '';
    const tabs = st.tabs.map(t => (t.id === tabId ? Object.assign({}, t, patch) : t));
    store.set({ tabs });
    if (tabId === st.activeTabId) {
      // Reuse the single activation path so the correct (possibly pooled)
      // webview receives the load and A.activeWebview stays authoritative.
      activateTab(tabId);
      A.dom.omnibox.value = url;
    } else if (A.tabpool && A.tabpool.enabled() && A.tabpool.has(tabId)) {
      A.tabpool.noteNavigation(tabId, url);
      try {
        const pending = A.tabpool.element(tabId).loadURL(url);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (_) {}
    }
    updateTabTitle(tabId, safeTitle);
    hideSuggestions();
  }

  async function continueInsecure(tabId) {
    const tab = store.get().tabs.find(t => t.id === tabId);
    if (!tab || !C.isValidHttpUrl(tab.httpCandidate) || !tab.httpCandidate.startsWith('http://')) return false;
    if (!window.electronAPI?.allowHttpOnce) return false;
    try {
      const result = await window.electronAPI.allowHttpOnce(tab.httpCandidate);
      if (!result || !result.ok) return false;
      navigate(tab.httpCandidate, tabId, { allowInsecure: true });
      return true;
    } catch (_) {
      return false;
    }
  }

  function updateTabUrl(tabId, url, httpCandidate) {
    if (!C.isValidHttpUrl(url)) return;
    store.set({ tabs: store.get().tabs.map(t => {
      if (t.id !== tabId) return t;
      const patch = { url };
      if (httpCandidate && C.isValidHttpUrl(httpCandidate) && C.upgradeToHttps(httpCandidate) === url) patch.httpCandidate = httpCandidate;
      else if (t.httpCandidate && C.upgradeToHttps(t.httpCandidate) !== url) patch.httpCandidate = '';
      return Object.assign({}, t, patch);
    }) });
    if (A.tabpool) A.tabpool.noteNavigation(tabId, url);
  }

  function clearHttpCandidate(tabId) {
    store.set({ tabs: store.get().tabs.map(t => (t.id === tabId && t.httpCandidate ? Object.assign({}, t, { httpCandidate: '' }) : t)) });
  }

  function updateTabTitle(tabId, title) {
    const safe = String(title || '').slice(0, C.LIMITS.MAX_TITLE);
    store.set({ tabs: store.get().tabs.map(t => (t.id === tabId ? Object.assign({}, t, { title: safe }) : t)) });
  }

  function updateTabFavicon(tabId, favicon) {
    const safe = C.sanitizeFavicon ? C.sanitizeFavicon(favicon) : '';
    if (!safe) return;
    let changed = false;
    const tabs = store.get().tabs.map(t => {
      if (t.id !== tabId || t.favicon === safe) return t;
      changed = true;
      return Object.assign({}, t, { favicon: safe });
    });
    if (!changed) return;
    store.set({ tabs });
    const tab = tabs.find(t => t.id === tabId);
    if (tab && tab.url) {
      let histChanged = false;
      const history = store.get().history.map(h => {
        if (h.url !== tab.url || h.favicon === safe) return h;
        histChanged = true;
        return Object.assign({}, h, { favicon: safe });
      });
      if (histChanged) { store.set({ history }); persistHistory(history); }
    }
  }

  // ── History ────────────────────────────────────────────────
  function addHistory(url, title, favicon) {
    if (!C.isValidHttpUrl(url)) return;
    if (url === 'about:blank' || url.startsWith('chrome-devtools')) return;
    const safeTitle = (typeof title === 'string' && title ? title : url).slice(0, C.LIMITS.MAX_TITLE);
    const tabFav = C.sanitizeFavicon ? C.sanitizeFavicon(favicon) : '';
    const existingFav = tabFav || ((store.get().history.find(h => h.url === url) || {}).favicon || '');
    const entry = { url: url.slice(0, C.LIMITS.MAX_URL), title: safeTitle, time: Date.now() };
    if (existingFav) entry.favicon = existingFav;
    const history = [entry].concat(store.get().history);
    if (history.length > C.LIMITS.MAX_HISTORY) history.length = C.LIMITS.MAX_HISTORY;
    store.set({ history });
    persistHistory(history);
  }

  function clearHistory(range) {
    const cutoffs = { hour: 3600000, day: 86400000, week: 604800000, month: 2592000000 };
    const st = store.get();
    const age = cutoffs[range];
    const history = range === 'all' || !age ? [] : st.history.filter(item => Date.now() - item.time <= age);
    store.set({ history });
    if (range === 'all' || !age) {
      try { localStorage.removeItem(HISTORY_KEY); } catch (_) {}
    }
    persistHistory(history);
  }

  // ── Downloads ──────────────────────────────────────────────
  function addDownload(d) {
    if (!d || typeof d.id !== 'string' || typeof d.filename !== 'string' || typeof d.url !== 'string') return;
    if (d.filename.length > 200 || d.url.length > C.LIMITS.MAX_URL || !/^dl-[a-z0-9-]{5,90}$/i.test(d.id)) return;
    const record = {
      id: d.id.slice(0, 100),
      filename: d.filename.slice(0, 100),
      url: d.url.slice(0, C.LIMITS.MAX_URL),
      received: 0, total: 0, paused: false, canResume: false,
      completed: false, active: true, available: true, state: 'progressing', time: Date.now(),
    };
    const existing = store.get().downloads.find(x => x.id === record.id);
    const downloads = existing
      ? store.get().downloads.map(x => x.id === record.id ? Object.assign({}, x, record) : x)
      : [record].concat(store.get().downloads);
    if (downloads.length > C.LIMITS.MAX_DOWNLOADS) downloads.length = C.LIMITS.MAX_DOWNLOADS;
    store.set({ downloads });
    persistDownloads();
  }

  function updateDownloadProgress(d) {
    if (!d || typeof d.id !== 'string') return;
    let changed = false;
    const downloads = store.get().downloads.map(x => {
      if (x.id !== d.id) return x;
      changed = true;
      return Object.assign({}, x, {
        received: Math.max(0, Number(d.received) || 0),
        total: Math.max(0, Number(d.total) || 0),
        paused: !!d.paused,
        canResume: !!d.canResume,
        active: true,
        state: d.paused ? 'paused' : 'progressing',
      });
    });
    if (!changed) return;
    store.set({ downloads });
  }

  function completeDownload(d) {
    if (!d || typeof d.id !== 'string') return;
    const state = typeof d.state === 'string' ? d.state.slice(0, 30) : (d.completed ? 'completed' : 'interrupted');
    const downloads = store.get().downloads.map(x => x.id === d.id
      ? Object.assign({}, x, {
          completed: state === 'completed',
          active: false,
          // Only a verified completed download has a file that can be opened
          // or revealed. Cancelled/interrupted items must not offer it.
          available: state === 'completed',
          metadataOnly: false,
          paused: false,
          canResume: false,
          state,
        })
      : x);
    store.set({ downloads });
    persistDownloads();
  }

  async function downloadAction(action, id) {
    if (!window.electronAPI?.downloadAction) return { error: 'Download controls are unavailable' };
    if (!['pause', 'resume', 'cancel', 'reveal', 'open'].includes(action)) return { error: 'Unknown download action' };
    try {
      const result = await window.electronAPI.downloadAction(action, id);
      if (result && result.ok && (action === 'pause' || action === 'resume')) {
        store.set({ downloads: store.get().downloads.map(x => x.id === id
          ? Object.assign({}, x, { paused: action === 'pause', state: action === 'pause' ? 'paused' : 'progressing' })
          : x) });
      }
      return result || { error: 'No response from the download manager' };
    } catch (err) {
      return { error: err.message || 'Download action failed' };
    }
  }

  function clearDownloads() {
    store.set({ downloads: [] });
    persistDownloads();
  }

  // ── Bookmarks ──────────────────────────────────────────────
  function addBookmark(url, title, folderPath) {
    if (!C.isValidHttpUrl(url)) return false;
    const st = store.get();
    if (st.bookmarks.some(b => b.url === url)) return false;
    if (st.bookmarks.length >= C.LIMITS.MAX_BOOKMARKS) return false;
    const safeTitle = (typeof title === 'string' && title ? title : url).slice(0, C.LIMITS.MAX_TITLE);
    const tabFav = (st.tabs.find(t => t.url === url) || {}).favicon || '';
    const histFav = ((st.history.find(h => h.url === url) || {}).favicon || '');
    const favicon = C.sanitizeFavicon ? C.sanitizeFavicon(tabFav || histFav) : '';
    const entry = { url, title: safeTitle, time: Date.now(), folderPath: bookmarkFormat.normalizeFolderPath(folderPath) };
    if (favicon) entry.favicon = favicon;
    const bookmarks = [entry].concat(st.bookmarks);
    store.set({ bookmarks });
    persistBookmarks();
    updateBookmarkBtn(url);
    return true;
  }

  function mergeBookmarks(list) {
    const st = store.get();
    const merged = bookmarkFormat.mergeBookmarks(st.bookmarks, list, C.LIMITS.MAX_BOOKMARKS);
    const added = merged.length - st.bookmarks.length;
    if (added > 0) {
      store.set({ bookmarks: merged });
      persistBookmarks();
      const tab = currentTab();
      if (tab) updateBookmarkBtn(tab.url);
    }
    return added;
  }

  function updateBookmark(originalUrl, patch) {
    const result = bookmarkFormat.updateBookmark(store.get().bookmarks, originalUrl, patch);
    if (result.error) return result;
    store.set({ bookmarks: result.bookmarks });
    persistBookmarks();
    const tab = currentTab();
    if (tab) updateBookmarkBtn(tab.url);
    return result;
  }

  function moveBookmark(url, folderPath) {
    const result = bookmarkFormat.moveBookmark(store.get().bookmarks, url, folderPath);
    if (result.error) return result;
    store.set({ bookmarks: result.bookmarks });
    persistBookmarks();
    return result;
  }

  function reorderBookmark(sourceUrl, targetUrl, position) {
    const result = bookmarkFormat.reorderBookmarks(store.get().bookmarks, sourceUrl, targetUrl, position);
    if (result.error) return result;
    store.set({ bookmarks: result.bookmarks });
    persistBookmarks();
    return result;
  }

  function createBookmarkFolder(folderPath) {
    const normalized = bookmarkFormat.normalizeFolderPath(folderPath);
    // Folders are implicit in bookmark paths; creating an empty folder is represented
    // by ensuring path is valid. We persist a lightweight marker in settings-less store? 
    // Instead, keep implicit model: folder exists when used. For explicit empty folder creation,
    // store a hidden marker entry in a separate localStorage key.
    const key = 'astarix-bookmark-folders-v1';
    const existing = C.readStoredArray(key, x => typeof x === 'string' && x.length <= 300, 200);
    const joined = normalized.join(' / ');
    if (!existing.includes(joined)) {
      existing.push(joined);
      C.writeStored(key, existing.slice(0, 200));
    }
    return { ok: true, folderPath: normalized };
  }

  function listBookmarkFolders() {
    const key = 'astarix-bookmark-folders-v1';
    const stored = C.readStoredArray(key, x => typeof x === 'string' && x.length <= 300, 200)
      .map(x => x.split(' / ').map(p => p.trim()).filter(Boolean)).filter(x => x.length);
    const fromBookmarks = (store.get().bookmarks || []).map(b => b.folderPath);
    const all = ['Bookmarks bar'];
    const seen = new Set(['Bookmarks bar']);
    for (const p of stored.concat(fromBookmarks)) {
      const n = bookmarkFormat.normalizeFolderPath(p);
      for (let i = 1; i <= n.length; i++) {
        const joined = n.slice(0, i).join(' / ');
        if (seen.has(joined)) continue;
        seen.add(joined);
        all.push(joined);
      }
    }
    return all;
  }

  function renameBookmarkFolder(fromPath, toName) {
    const result = bookmarkFormat.renameFolder(store.get().bookmarks, fromPath, toName);
    if (result.error) return result;
    // update explicit folder markers
    const key = 'astarix-bookmark-folders-v1';
    const from = bookmarkFormat.normalizeFolderPath(fromPath).join(' / ');
    const base = bookmarkFormat.normalizeFolderPath(fromPath).slice(0, -1);
    const cleanName = String(toName || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100);
    const to = base.concat(cleanName).join(' / ');
    const stored = C.readStoredArray(key, x => typeof x === 'string' && x.length <= 300, 200).map(p => {
      if (p === from) return to;
      if (p.startsWith(from + ' / ')) return to + p.slice(from.length);
      return p;
    });
    C.writeStored(key, Array.from(new Set(stored)).slice(0, 200));
    store.set({ bookmarks: result.bookmarks });
    persistBookmarks();
    return result;
  }

  function deleteBookmarkFolder(folderPath, mode) {
    const result = bookmarkFormat.deleteFolder(store.get().bookmarks, folderPath, mode);
    if (result.error) return result;
    const key = 'astarix-bookmark-folders-v1';
    const target = bookmarkFormat.normalizeFolderPath(folderPath).join(' / ');
    const stored = C.readStoredArray(key, x => typeof x === 'string' && x.length <= 300, 200)
      .filter(p => !(p === target || p.startsWith(target + ' / ')));
    C.writeStored(key, stored);
    store.set({ bookmarks: result.bookmarks });
    persistBookmarks();
    const tab = currentTab();
    if (tab) updateBookmarkBtn(tab.url);
    return result;
  }

  function removeBookmark(url) {
    store.set({ bookmarks: store.get().bookmarks.filter(b => b.url !== url) });
    persistBookmarks();
    const st = store.get();
    updateBookmarkBtn(st.activeTabId ? (st.tabs.find(t => t.id === st.activeTabId) || {}).url : '');
  }

  function toggleBookmark() {
    const st = store.get();
    const tab = st.tabs.find(t => t.id === st.activeTabId);
    if (!tab || !tab.url) return;
    if (st.bookmarks.some(b => b.url === tab.url)) removeBookmark(tab.url);
    else addBookmark(tab.url, tab.title);
  }

  function isBookmarked(url) {
    return !!url && store.get().bookmarks.some(b => b.url === url);
  }

  function updateBookmarkBtn(url) {
    A.dom.bookmarkBtn.classList.toggle('bookmarked', isBookmarked(url));
  }

  // ── Extensions ─────────────────────────────────────────────
  function addExtension(name, path) {
    if (typeof name !== 'string' || typeof path !== 'string') return;
    if (name.length > 100 || path.length > 260) return;
    const st = store.get();
    if (st.extensions.some(e => e.path === path)) return;
    if (st.extensions.length >= C.LIMITS.MAX_EXTENSIONS) return;
    store.set({ extensions: st.extensions.concat({ name: name.slice(0, 100), path: path.slice(0, 260) }) });
    persistExtensions();
  }

  // ── Settings ───────────────────────────────────────────────
  function updateSettings(partial) {
    const previous = store.get().settings;
    const next = C.sanitizeSettings(Object.assign({}, previous, partial));
    store.set({ settings: next });
    persistSettings();
    applySettings();
    if (previous.keepTabs !== next.keepTabs) applyKeepTabs(next.keepTabs);
    // A lower cap must evict now, not on the next tab activation.
    if (previous.keepAliveCap !== next.keepAliveCap && A.tabpool && A.tabpool.enabled()) A.tabpool.evictIfNeeded();
    // Always resync the form: sanitization may have replaced a value, so the
    // controls must never drift from the stored state. This is a handful of
    // property writes on existing nodes, so it stays cheap.
    if (A.ui && A.ui.renderSettings) A.ui.renderSettings();
  }

  function resetSettings() {
    const previous = store.get().settings;
    const next = C.sanitizeSettings(Object.assign({}, C.DEFAULT_SETTINGS));
    store.set({ settings: next });
    persistSettings();
    applySettings();
    if (previous.keepTabs !== next.keepTabs) applyKeepTabs(next.keepTabs);
    if (A.ui && A.ui.renderSettings) A.ui.renderSettings();
  }

  // ── Theme + optional website darkening ──────────────────────
  const darkQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const darkCssKeys = new WeakMap();
  const DARK_SITE_CSS = `
    html { color-scheme: dark !important; filter: invert(1) hue-rotate(180deg) !important; background: #0d0d12 !important; }
    img, video, picture, canvas, svg, iframe, object, embed { filter: invert(1) hue-rotate(180deg) !important; }
    body { background: #111 !important; }
  `;

  function resolvedTheme() {
    const mode = store.get().settings.theme;
    if (mode === 'dark' || mode === 'light') return mode;
    return darkQuery && darkQuery.matches ? 'dark' : 'light';
  }

  function applyTheme() {
    const light = resolvedTheme() === 'light';
    document.body.classList.toggle('light', light);
    // Native form controls and scrollbars follow the same theme.
    document.documentElement.style.colorScheme = light ? 'light' : 'dark';
  }

  function watchSystemTheme() {
    if (!darkQuery) return;
    const onChange = () => { if (store.get().settings.theme === 'auto') applySettings(); };
    if (typeof darkQuery.addEventListener === 'function') darkQuery.addEventListener('change', onChange);
    else if (typeof darkQuery.addListener === 'function') darkQuery.addListener(onChange);
  }

  function shouldDarkSite(url) {
    const s = store.get().settings;
    if (!s.darkSites) return false;
    if (/\.pdf(?:$|[?#])/i.test(url || '')) return false;
    const host = C.hostnameOf(url);
    return !!host && !s.darkSiteExceptions.some(site => host === site || host.endsWith('.' + site));
  }

  async function clearDarkSites(el) {
    const target = el || A.dom.webview;
    if (!target) return;
    const previous = darkCssKeys.get(target);
    if (!previous) return;
    darkCssKeys.delete(target);
    try { await target.removeInsertedCSS(previous); } catch (_) {}
  }

  async function applyDarkSites(el) {
    const target = el || A.dom.webview;
    if (!target) return;
    await clearDarkSites(target);
    let url = '';
    try { url = target.getURL(); } catch (_) {}
    if (!url && target === A.dom.webview) url = (currentTab() || {}).url || '';
    if (!shouldDarkSite(url)) return;
    try {
      const key = await target.insertCSS(DARK_SITE_CSS);
      if (key) darkCssKeys.set(target, key);
    } catch (_) {}
  }

  function applyDarkSitesAll() {
    A.dom.webviewSlots.forEach(el => applyDarkSites(el));
  }

  function applyKeepTabs(on) {
    if (!A.tabpool) return;
    if (on) {
      const tab = currentTab();
      if (tab && tab.url) A.tabpool.activate(tab);
    } else {
      A.tabpool.releaseAll();
      A.activeWebview = null;
      A.dom.baseWebview.classList.remove('active');
      const tab = currentTab();
      if (tab && tab.url) {
        A.dom.baseWebview.classList.add('active');
        loadWebview(tab.url);
        notifyActiveWebview();
      }
    }
  }

  function applySettings() {
    const st = store.get();
    const s = st.settings;
    applyTheme();
    applyDarkSitesAll();
    applyPerfMode(s.perfMode);
    const a = C.ACCENTS[s.accent] || C.ACCENTS.purple;
    const root = document.documentElement.style;
    const light = resolvedTheme() === 'light';
    root.setProperty('--purple-deep', a.deep);
    root.setProperty('--purple-brand', a.brand);
    root.setProperty('--purple-vibrant', a.vibrant);
    root.setProperty('--purple-soft', a.soft);
    root.setProperty('--purple-subtle', hexToRgba(a.brand, 0.12));
    // Accent text is theme-aware: a light brand tint on near-black surfaces,
    // the deep brand on light surfaces. Filled controls always use the deep
    // brand so white labels stay legible in both themes.
    root.setProperty('--brand', a.brand);
    root.setProperty('--brand-deep', a.deep);
    root.setProperty('--accent', light ? a.deep : a.vibrant);
    root.setProperty('--accent-hover', light ? a.deep : a.soft);
    root.setProperty('--accent-solid', a.deep);
    root.setProperty('--accent-soft', hexToRgba(a.brand, light ? 0.10 : 0.14));
    root.setProperty('--accent-line', hexToRgba(a.brand, light ? 0.38 : 0.46));
    setEngine(s.engine);
    setZoom(s.zoom);
    A.dom.ntp.style.background = s.ntpBackground || '';
    const scHidden = !s.showShortcuts;
    A.dom.ntpSectionLabel.classList.toggle('hidden', scHidden);
    A.dom.ntpShortcuts.classList.toggle('hidden', scHidden);
    if (A.dom.bmBar) A.dom.bmBar.classList.toggle('hidden', !s.showBookmarksBar || !st.bookmarks.length);
    // Send the real value, including an empty string: clearing the setting
    // must reset the main-process default folder as well.
    if (window.electronAPI?.setDownloadsFolder) window.electronAPI.setDownloadsFolder(s.downloadsDir);
    if (window.electronAPI?.setHttpsOnly) window.electronAPI.setHttpsOnly(!!s.httpsOnly);
    if (window.electronAPI?.setAdblockConfig) window.electronAPI.setAdblockConfig(!!s.adblock, s.trustedSites);
  }

  // Performance mode: strips animations, blur and shadows for weak GPUs.
  // "auto" turns it on when the machine reports few CPU cores or little memory.
  function perfModeActive(mode) {
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    const cores = navigator.hardwareConcurrency || 2;
    const mem = navigator.deviceMemory || 4;
    return cores <= 2 || mem <= 4;
  }

  // Explains the current mode so the settings panel can tell the user
  // whether it is actually running, and why.
  function perfModeInfo() {
    const cores = navigator.hardwareConcurrency || 2;
    const mem = navigator.deviceMemory || 4;
    const low = cores <= 2 || mem <= 4;
    const active = perfModeActive(store.get().settings.perfMode);
    return { active, cores, mem, low, mode: store.get().settings.perfMode };
  }

  // Tells the main process whether the next launch should use the lean
  // Chromium profile. Flags can only change at startup, so the user is told
  // when a restart is required for the choice to take effect.
  function pushMemorySaver(on) {
    if (window.electronAPI && window.electronAPI.setMemorySaver) {
      window.electronAPI.setMemorySaver(!!on);
    }
  }

  function applyPerfMode(mode) {
    document.body.classList.toggle('perf-lite', perfModeActive(mode));
    pushMemorySaver(perfModeActive(mode));
    renderPerfBadge();
  }

  // A visible marker, because with animations and blur removed the change
  // is otherwise easy to miss.
  function renderPerfBadge() {
    const body = document.body;
    let badge = document.getElementById('perf-badge');
    if (!body.classList.contains('perf-lite')) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'perf-badge';
      badge.textContent = 'Lite mode';
      badge.title = 'Animations, blur and shadows are disabled to reduce CPU and GPU usage.';
      document.body.appendChild(badge);
    }
  }
  function hexToRgba(hex, alpha) {
    const h = String(hex || '').replace('#', '');
    const n = parseInt(h, 16);
    if (!isFinite(n) || h.length !== 6) return `rgba(139, 62, 255, ${alpha})`;
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  // ── Suggestions ────────────────────────────────────────────
  let suggestTimer = null;
  let suggestGeneration = 0;
  function scheduleSuggestions(query, onResult) {
    clearTimeout(suggestTimer);
    const generation = ++suggestGeneration;
    const st = store.get();
    if (!st.settings.suggestions) { onResult([]); return; }
    if (typeof query !== 'string' || query.length < 2 || query.length > 200) { onResult([]); return; }
    suggestTimer = setTimeout(async () => {
      const list = await fetchSuggestions(query);
      // A late response to an older query must never hide or replace the
      // suggestions the user is looking at now.
      if (generation !== suggestGeneration) return;
      if (store.get().settings.suggestions) onResult(list);
    }, 250);
  }

  async function fetchSuggestions(query) {
    if (!store.get().settings.suggestions) return [];
    if (typeof query !== 'string' || query.length > 200) return [];
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const r = await fetch(`https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!r.ok) return [];
      const data = await r.json();
      const arr = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
      return arr.slice(0, 8).filter(x => typeof x === 'string' && x.length <= 200);
    } catch (_) { return []; }
  }

  function showSuggestions(query, suggestions) {
    const box = A.dom.suggestions;
    box.textContent = '';
    const st = store.get();
    const searchUrl = C.buildUrl(query, st.engine);

    const mk = (cls, text, url) => {
      const item = document.createElement('div');
      item.className = 'suggestion-item' + (cls ? ' ' + cls : '');
      item.dataset.url = url;
      const icon = document.createElement('div');
      icon.className = 'suggestion-icon ' + (cls === 'search' ? 'search' : 'url');
      icon.textContent = cls === 'search' ? st.engine.slice(0, 1).toUpperCase() : '↗';
      const span = document.createElement('span');
      span.className = 'suggestion-text';
      span.textContent = text;
      item.appendChild(icon);
      item.appendChild(span);
      item.addEventListener('click', () => {
        if (st.activeTabId) navigate(url, st.activeTabId);
        else {
          const id = createTab();
          if (id != null) navigate(url, id);
        }
        hideSuggestions();
      });
      return item;
    };

    box.appendChild(mk('search', `Search "${query}"`, searchUrl));
    suggestions.slice(0, 5).forEach(s => {
      const url = C.normalizeInput(s) || C.buildUrl(s, st.engine);
      box.appendChild(mk(null, s, url));
    });
    store.set({ suggestionIdx: -1 });
    box.classList.remove('hidden');
  }

  function hideSuggestions() {
    suggestGeneration++;
    clearTimeout(suggestTimer);
    store.set({ suggestionIdx: -1 });
    A.dom.suggestions.classList.add('hidden');
    A.dom.suggestions.textContent = '';
  }

  function highlightSuggestion(idx) {
    const items = A.dom.suggestions.querySelectorAll('.suggestion-item');
    if (!items.length) return;
    const clamped = Math.max(-1, Math.min(idx, items.length - 1));
    store.set({ suggestionIdx: clamped });
    items.forEach((el, i) => el.classList.toggle('selected', i === clamped));
  }

  function selectedSuggestion() {
    const st = store.get();
    if (st.suggestionIdx < 0) return null;
    const items = A.dom.suggestions.querySelectorAll('.suggestion-item');
    const el = items[st.suggestionIdx];
    return el ? el.dataset.url : null;
  }

  // The marker file is written on boot as well as on change: it can be
  // lost (fresh profile, cleaned user data) while the setting is still "on",
  // and then the next launch would silently use the heavy profile again.
  function syncMemorySaver() {
    pushMemorySaver(perfModeActive(store.get().settings.perfMode));
  }

  A.state = {
    store, persistSettings, persistBookmarks, persistDownloads, persistExtensions,
    setEngine, cycleEngine, setZoom, zoomBy,
    createTab, activateTab, closeTab, setPinned, closeOtherTabs, closeTabsToTheRight, visibleTabs, duplicateTab, restoreRecentlyClosed,
    restoreSession, sessionSnapshot, currentTab, navigate, continueInsecure, updateTabUrl, clearHttpCandidate, updateTabTitle, updateTabFavicon, unloadWebview, upgradeUrl, notifyActiveWebview,
    addHistory, clearHistory, addDownload, updateDownloadProgress, completeDownload, downloadAction, clearDownloads,
    addBookmark, removeBookmark, mergeBookmarks, updateBookmark, moveBookmark, reorderBookmark,
    createBookmarkFolder, listBookmarkFolders, renameBookmarkFolder, deleteBookmarkFolder,
    toggleBookmark, isBookmarked, updateBookmarkBtn,
    addExtension, updateSettings, resetSettings, applySettings, applyKeepTabs, applyPerfMode, perfModeActive, pushMemorySaver, syncMemorySaver, perfModeInfo, renderPerfBadge,
    applyTheme, watchSystemTheme, applyDarkSites, clearDarkSites, applyDarkSitesAll, shouldDarkSite,
    scheduleSuggestions, showSuggestions, hideSuggestions, highlightSuggestion, selectedSuggestion,
    hexToRgba,
  };
})(window.Astarix);