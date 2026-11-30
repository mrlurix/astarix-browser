// ─────────────────────────────────────────────────────────────
// App bootstrap — wiring only. Feature logic lives in core modules:
// rn/store/config/dom/state/ui/panels plus focused feature modules.
// ─────────────────────────────────────────────────────────────

(function (A) {
  const { dom, state, ui, panels } = A;
  const C = A.config;
  const wiredWebviews = new WeakSet();

  const RELOAD_ICON = '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';
  const STOP_ICON = '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M6 18l8.5-6L6 6v12zm2-3.14L11.03 12 8 9.14v5.72zM16 6h2v12h-2z"/></svg>';

  function owningTabId(el, fixedTabId) {
    return fixedTabId != null ? fixedTabId : state.store.get().activeTabId;
  }

  function isActiveWebview(el) {
    return el === dom.webview;
  }

  function updateSecurityBadge(url) {
    const badge = document.getElementById('url-badge');
    if (!badge) return;
    const secure = typeof url === 'string' && url.startsWith('https://');
    badge.classList.toggle('secure', secure);
    badge.classList.toggle('insecure', !secure);
    badge.title = secure ? 'Secure connection' : (url && url.startsWith('http://') ? 'Not encrypted' : 'New tab');
  }

  function setTabLoading(tabId, loading) {
    if (tabId == null) return;
    const el = document.querySelector(`.tab[data-tab-id="${tabId}"]`);
    if (el) el.classList.toggle('loading', !!loading);
  }

  // createTab() returns null at MAX_TABS. Never pass that value to navigate(),
  // which would otherwise reuse the active tab and destroy its page.
  function openInNewTab(url) {
    const id = state.createTab();
    if (id == null) return false;
    state.navigate(url, id);
    return true;
  }

  function handleDrop(event) {
    event.preventDefault();
    event.stopPropagation();
    // A drop can arrive from either listener; both counters must be cleared
    // or one region stays stuck in the drag state.
    dragDepth = 0;
    dropZoneDragDepth = 0;
    document.getElementById('content').classList.remove('drop-target');
    const dt = event.dataTransfer;
    if (!dt || Array.from(dt.types || []).includes('Files')) {
      ui.toast('Drop a web link, not a file', 'error');
      return;
    }
    let candidate = '';
    const uri = dt.getData('text/uri-list') || dt.getData('text/x-moz-url') || '';
    if (uri) candidate = uri.split(/\r?\n/).find(line => line && !line.startsWith('#') && line !== '\r') || '';
    if (!candidate) candidate = (dt.getData('text/plain') || '').trim().slice(0, 2000);
    const url = C.normalizeInput(candidate);
    if (!url || !C.isValidHttpUrl(url)) {
      ui.toast('Only valid HTTP(S) links can be dropped here', 'error');
      return;
    }
    const st = state.store.get();
    if (st.activeTabId) state.navigate(url, st.activeTabId);
    else openInNewTab(url);
    ui.toast('Link opened in the current tab');
  }

  let dragDepth = 0;
  let dropZoneDragDepth = 0;
  function wireDrop(el) {
    el.addEventListener('dragenter', event => {
      event.preventDefault();
      dragDepth++;
      try { event.dataTransfer.dropEffect = 'link'; } catch (_) {}
    });
    el.addEventListener('dragover', event => {
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'link'; } catch (_) {}
    });
    el.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) document.getElementById('content').classList.remove('drop-target');
    });
    el.addEventListener('drop', handleDrop);
  }

  // Every live webview is wired exactly once. Pooled guests receive a fixed
  // tab id so background title/navigation events update the correct tab.
  A.wireWebview = (el, fixedTabId) => {
    if (!el || wiredWebviews.has(el)) return;
    wiredWebviews.add(el);

    el.addEventListener('dom-ready', () => {
      if (isActiveWebview(el)) panels.applyZoom();
      state.applyDarkSites(el);
      if (isActiveWebview(el)) {
        state.notifyActiveWebview();
        if (findOpen && dom.findInput.value) runFind(false);
      }
    });
    el.addEventListener('did-attach', () => { if (isActiveWebview(el)) state.notifyActiveWebview(); });

    el.addEventListener('page-title-updated', event => {
      if (fixedTabId == null && !isActiveWebview(el)) return;
      const tabId = owningTabId(el, fixedTabId);
      if (tabId == null) return;
      const safe = typeof event.title === 'string' ? event.title.slice(0, C.LIMITS.MAX_TITLE) : '';
      state.updateTabTitle(tabId, safe);
      ui.updateTabTitleView(tabId, safe);
    });

    el.addEventListener('did-navigate', event => {
      if (fixedTabId == null && !isActiveWebview(el)) return;
      if (event.url === 'about:blank' || !C.isValidHttpUrl(event.url)) return;
      const tabId = owningTabId(el, fixedTabId);
      if (tabId == null) return;
      state.updateTabUrl(tabId, event.url);
      const tab = state.store.get().tabs.find(t => t.id === tabId);
      if (isActiveWebview(el)) {
        dom.omnibox.value = event.url;
        state.updateBookmarkBtn(event.url);
      }
      state.addHistory(event.url, tab && tab.title, tab && tab.favicon);
    });

    el.addEventListener('did-navigate-in-page', event => {
      if (fixedTabId == null && !isActiveWebview(el)) return;
      if (event.url === 'about:blank' || !event.isMainFrame || !C.isValidHttpUrl(event.url)) return;
      const tabId = owningTabId(el, fixedTabId);
      if (tabId == null) return;
      state.updateTabUrl(tabId, event.url);
      if (isActiveWebview(el)) {
        dom.omnibox.value = event.url;
        state.updateBookmarkBtn(event.url);
      }
    });

    el.addEventListener('did-start-loading', () => {
      if (A.reader) A.reader.reset(el);
      state.clearDarkSites(el);
      // The address bar shows the secure target as soon as a load starts.
      // The network request itself keeps its original URL so the main process
      // can enforce the upgrade and own the failure prompt.
      const tabId = owningTabId(el, fixedTabId);
      const tab = tabId != null ? state.store.get().tabs.find(t => t.id === tabId) : null;
      if (tab && tab.httpCandidate && tab.url === tab.httpCandidate && state.store.get().settings.httpsOnly) {
        state.updateTabUrl(tabId, C.upgradeToHttps(tab.url), tab.httpCandidate);
      }
      setTabLoading(owningTabId(el, fixedTabId), true);
      if (isActiveWebview(el)) dom.navBtns.reload.innerHTML = STOP_ICON;
    });
    el.addEventListener('did-stop-loading', () => {
      setTabLoading(owningTabId(el, fixedTabId), false);
      if (isActiveWebview(el)) dom.navBtns.reload.innerHTML = RELOAD_ICON;
    });

    el.addEventListener('did-fail-load', event => {
      if (event.errorCode === -3 || !event.isMainFrame) return;
      if (!isActiveWebview(el)) return;
      // The main process is the single authority for the HTTPS failure prompt
      // and the one-shot HTTP override. Showing a second confirm here used to
      // produce two dialogs and two competing loadURL calls.
      const tab = state.currentTab();
      if (tab && tab.httpCandidate && tab.url === event.validatedURL) state.clearHttpCandidate(tab.id);
      console.log('Load failed:', event.errorDescription, 'for', event.validatedURL);
    });

    el.addEventListener('will-navigate', event => {
      if (typeof event.url !== 'string' || !C.isValidHttpUrl(event.url)) {
        event.preventDefault();
        return;
      }
      if (state.store.get().settings.httpsOnly && /^http:/i.test(event.url)) {
        event.preventDefault();
        // Only record the upgraded target here. The main process performs the
        // single load and owns the failure dialog + one-shot HTTP override.
        const upgraded = C.upgradeToHttps(event.url);
        const tabId = owningTabId(el, fixedTabId);
        if (tabId != null) state.updateTabUrl(tabId, upgraded, event.url);
      }
    });

    el.addEventListener('new-window', event => {
      event.preventDefault();
      if (C.isValidHttpUrl(event.url)) openInNewTab(event.url);
    });

    // Exactly one find-result listener per webview.
    el.addEventListener('found-in-page', event => {
      if (!findOpen) return;
      // The webview tag does not always expose requestId on this DOM event
      // (webContents does). Only filter when the event actually carries one.
      if (typeof event.requestId === 'number') {
        if (findRequestId === null) findRequestId = event.requestId;
        if (event.requestId !== findRequestId) return;
      }
      if (isActiveWebview(el)) ui.updateFindCount(event.result || {});
    });

    wireDrop(el);
  };

  A.wireWebview(dom.baseWebview);

  // ── Find in page ────────────────────────────────────────────
  let findOpen = false;
  let findStarted = false;
  let findTarget = null;
  let findRequestId = 0;
  // null means "no id observed yet": the first found-in-page event of a new
  // session establishes the id, so a missing numeric return value from the
  // webview wrapper cannot silently suppress every result.
  function resetFindSession() { findStarted = false; findRequestId = null; }
  function clearFindTarget(target) {
    const el = target || findTarget;
    if (!el) return;
    try { el.stopFindInPage('clearSelection'); } catch (_) {}
    if (!target || target === findTarget) findTarget = null;
  }
  function openFind() {
    findOpen = true;
    resetFindSession();
    findTarget = dom.webview;
    dom.findBar.classList.remove('hidden');
    dom.findInput.focus();
    dom.findInput.select();
    if (dom.findInput.value) runFind(false);
  }
  function closeFind() {
    clearFindTarget();
    resetFindSession();
    if (!findOpen) return;
    findOpen = false;
    dom.findBar.classList.add('hidden');
    ui.updateFindCount({ activeMatchOrdinal: 0, matches: 0 });
  }
  function runFind(forward) {
    const query = dom.findInput.value;
    if (!query) {
      clearFindTarget();
      resetFindSession();
      ui.updateFindCount({ activeMatchOrdinal: 0, matches: 0 });
      return;
    }
    const target = dom.webview;
    // Highlights live on the guest that received the request, not on whatever
    // webview happens to be active when the tab is switched.
    if (findTarget && findTarget !== target) clearFindTarget(findTarget);
    findTarget = target;
    try {
      const options = { forward, matchCase: false };
      // Electron expects findNext: true only for follow-up requests.
      if (findStarted) options.findNext = true;
      const id = target.findInPage(query, options);
      if (typeof id === 'number') findRequestId = id;
      else findRequestId = null;
      findStarted = true;
    } catch (_) {}
  }
  dom.findInput.addEventListener('input', () => { resetFindSession(); runFind(false); });
  dom.findInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); runFind(!event.shiftKey); }
    else if (event.key === 'Escape') { event.preventDefault(); closeFind(); dom.webview.focus(); }
  });
  document.getElementById('find-close').addEventListener('click', () => { closeFind(); dom.webview.focus(); });
  document.getElementById('find-prev').addEventListener('click', () => runFind(false));
  document.getElementById('find-next').addEventListener('click', () => runFind(true));

  // ── Navigation buttons ─────────────────────────────────────
  dom.navBtns.back.addEventListener('click', () => { if (dom.webview.canGoBack()) dom.webview.goBack(); });
  dom.navBtns.fwd.addEventListener('click', () => { if (dom.webview.canGoForward()) dom.webview.goForward(); });
  function reloadOrStop() {
    const el = dom.webview;
    let loading = false;
    try { loading = typeof el.isLoadingMainFrame === 'function' ? el.isLoadingMainFrame() : false; } catch (_) {}
    if (loading) { try { el.stop(); } catch (_) {} }
    else { try { el.reload(); } catch (_) {} }
    dom.navBtns.reload.innerHTML = loading ? STOP_ICON : RELOAD_ICON;
  }
  dom.navBtns.reload.addEventListener('click', reloadOrStop);
  dom.newtabBtn.addEventListener('click', () => state.createTab());
  dom.bookmarkBtn.addEventListener('click', () => state.toggleBookmark());
  document.getElementById('ai-btn').addEventListener('click', () => openAssistant('ask'));
  document.getElementById('ntp-ask').addEventListener('click', () => openAssistant('ask'));

  document.getElementById('min-btn').addEventListener('click', () => window.electronAPI.minimize());
  document.getElementById('max-btn').addEventListener('click', () => window.electronAPI.maximize());
  document.getElementById('close-btn').addEventListener('click', () => window.electronAPI.close());

  // ── Omnibox ────────────────────────────────────────────────
  dom.omnibox.addEventListener('focus', function () {
    const tab = state.currentTab();
    if (tab && tab.url) this.select();
  });
  dom.omnibox.addEventListener('keydown', event => {
    const st = state.store.get();
    if (event.key === 'Enter') {
      const picked = state.selectedSuggestion();
      const target = picked || dom.omnibox.value;
      if (st.activeTabId) state.navigate(target, st.activeTabId);
      else openInNewTab(target);
      state.hideSuggestions();
      dom.omnibox.blur();
      return;
    }
    if (event.key === 'Escape') { state.hideSuggestions(); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); state.highlightSuggestion(st.suggestionIdx + 1); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); state.highlightSuggestion(st.suggestionIdx - 1); return; }
    const value = event.target.value.trim();
    if (value.length > 1) {
      state.scheduleSuggestions(value, list => {
        if (dom.omnibox.value.trim() === value) state.showSuggestions(value, list);
        else state.hideSuggestions();
      });
    } else state.hideSuggestions();
  });
  dom.ntpSearch.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    const value = dom.ntpSearch.value.trim();
    if (!value) return;
    const st = state.store.get();
    if (st.activeTabId) state.navigate(value, st.activeTabId);
    else openInNewTab(value);
    dom.ntpSearch.value = '';
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('#omnibox-container')) state.hideSuggestions();
  });
  dom.engineIndicators.forEach(el => el.addEventListener('click', () => state.cycleEngine()));

  // ── URL drop zone ──────────────────────────────────────────
  const dropZone = document.getElementById('content');
  if (dropZone) {
    dropZone.addEventListener('dragenter', event => {
      event.preventDefault();
      dropZoneDragDepth++;
      dropZone.classList.add('drop-target');
      try { event.dataTransfer.dropEffect = 'link'; } catch (_) {}
    });
    dropZone.addEventListener('dragover', event => {
      event.preventDefault();
      try { event.dataTransfer.dropEffect = 'link'; } catch (_) {}
    });
    dropZone.addEventListener('dragleave', () => {
      dropZoneDragDepth = Math.max(0, dropZoneDragDepth - 1);
      if (!dropZoneDragDepth) dropZone.classList.remove('drop-target');
    });
    dropZone.addEventListener('drop', handleDrop);
  }

  // ── Panels ─────────────────────────────────────────────────
  ['history', 'downloads', 'bookmarks', 'extensions', 'about', 'settings', 'privacy'].forEach(name => {
    const closeBtn = document.getElementById(name + '-close');
    if (closeBtn) closeBtn.addEventListener('click', () => panels.closePanel());
  });
  dom.panelOverlay.addEventListener('click', () => panels.closePanel());
  document.getElementById('history-clear').addEventListener('click', () => { state.clearHistory('all'); ui.renderHistory(); });
  document.getElementById('downloads-clear').addEventListener('click', () => { state.clearDownloads(); ui.renderDownloads(); });
  document.getElementById('bookmarks-clear').addEventListener('click', () => {
    const count = state.store.get().bookmarks.length;
    if (!count) { ui.toast('No bookmarks to clear'); return; }
    if (!window.confirm(`Clear all ${count} bookmarks?\n\nThis action cannot be undone.`)) return;
    state.store.set({ bookmarks: [] });
    try { localStorage.removeItem('astarix-bookmark-folders-v1'); } catch (_) {}
    state.persistBookmarks();
    ui.renderBookmarks();
    ui.renderBookmarksBar();
    ui.renderNtpShortcuts();
    ui.toast('All bookmarks cleared');
  });

  document.getElementById('ext-load-btn').addEventListener('click', async () => {
    if (!window.electronAPI?.loadExtension) return;
    try {
      const result = await window.electronAPI.loadExtension();
      if (result && result.name) { state.addExtension(result.name, result.path); ui.renderExtensions(); }
      else if (result && result.error) ui.toast(result.error, 'error');
    } catch (err) { ui.toast(err.message || 'Extension loading failed', 'error'); }
  });

  // ── Settings bindings ──────────────────────────────────────
  document.querySelectorAll('#settings-nav button').forEach(button => {
    button.addEventListener('click', () => {
      const target = document.getElementById(button.dataset.target);
      if (!target) return;
      document.querySelectorAll('#settings-nav button').forEach(b => b.classList.toggle('active', b === button));
      target.scrollIntoView({ block: 'start', behavior: 'auto' });
      if (button.dataset.target === 'settings-ai') {
        Promise.all([ensureAiPanel(), ensureAiSettings()]).then(([panel, settings]) => {
          if (settings) settings.refresh();
          if (panel) panel.refreshSettings();
        });
      }
    });
  });

  const on = (id, eventName, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(eventName, fn);
  };
  on('set-theme', 'change', event => {
    if (['dark', 'light', 'auto'].includes(event.target.value)) state.updateSettings({ theme: event.target.value });
  });
  on('set-startup', 'change', event => {
    if (['session', 'newtab', 'homepage'].includes(event.target.value)) state.updateSettings({ startup: event.target.value });
  });
  on('set-homepage', 'change', event => {
    const value = event.target.value.trim().slice(0, 500);
    const normalized = C.normalizeInput(value);
    if (value && !normalized) { ui.toast('Enter a valid HTTP(S) homepage', 'error'); ui.renderSettings(); return; }
    state.updateSettings({ homepage: normalized || C.DEFAULT_SETTINGS.homepage });
  });
  on('set-shortcuts', 'change', event => { state.updateSettings({ showShortcuts: !!event.target.checked }); ui.renderNtpShortcuts(); });
  on('set-bookmarks-bar', 'change', event => { state.updateSettings({ showBookmarksBar: !!event.target.checked }); ui.renderBookmarksBar(); });
  on('set-ntp-bg', 'change', event => { if (/^#[0-9a-fA-F]{6}$/.test(event.target.value)) state.updateSettings({ ntpBackground: event.target.value }); });
  on('set-engine', 'change', event => { if (C.hasEngine(event.target.value)) state.updateSettings({ engine: event.target.value }); });
  on('set-suggestions', 'change', event => state.updateSettings({ suggestions: !!event.target.checked }));
  on('set-zoom', 'change', event => { state.updateSettings({ zoom: parseFloat(event.target.value) }); state.setZoom(state.store.get().settings.zoom); });
  on('set-perf', 'change', event => {
    const value = event.target.value;
    if (['auto', 'on', 'off'].includes(value)) {
      state.updateSettings({ perfMode: value });
      ui.renderPerfStatus();
      ui.setPerfNote('Chromium profile changes apply after you restart Astarix.', 'note-restart');
    }
  });
  on('set-downloads', 'change', event => {
    const value = event.target.value.trim().slice(0, 260);
    if (value.includes('\0')) return;
    state.updateSettings({ downloadsDir: value });
    if (window.electronAPI?.setDownloadsFolder) window.electronAPI.setDownloadsFolder(value);
  });
  on('set-restore-session', 'change', event => state.updateSettings({ restoreSession: !!event.target.checked }));
  on('set-adblock', 'change', event => { state.updateSettings({ adblock: !!event.target.checked }); refreshAdblockStatus(); });
  on('set-https-only', 'change', event => state.updateSettings({ httpsOnly: !!event.target.checked }));
  on('set-dark-sites', 'change', event => { state.updateSettings({ darkSites: !!event.target.checked }); state.applyDarkSitesAll(); });
  on('set-keep-tabs', 'change', event => state.updateSettings({ keepTabs: !!event.target.checked }));
  on('set-keep-cap', 'change', event => state.updateSettings({ keepAliveCap: parseInt(event.target.value, 10) }));
  on('set-translation-provider', 'change', event => state.updateSettings({ translationProvider: event.target.value }));
  on('set-translation-language', 'change', event => {
    const value = event.target.value.trim();
    if (/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(value)) state.updateSettings({ translationLanguage: value });
    else ui.renderSettings();
  });
  document.querySelectorAll('#set-accent-row .swatch').forEach(button => {
    button.addEventListener('click', () => { state.updateSettings({ accent: button.dataset.accent }); ui.renderSettings(); });
  });
  on('set-reset', 'click', () => { state.resetSettings(); ui.renderSettings(); ui.renderNtpShortcuts(); ui.renderBookmarksBar(); refreshAdblockStatus(); });
  on('trust-current-site', 'click', () => {
    const tab = state.currentTab();
    const host = C.hostnameOf(tab && tab.url);
    if (!host) { ui.toast('Open a website first', 'error'); return; }
    if (state.store.get().settings.trustedSites.includes(host)) { ui.toast('This site is already trusted'); return; }
    state.updateSettings({ trustedSites: state.store.get().settings.trustedSites.concat(host) });
    ui.toast('Protection disabled for ' + host);
  });
  on('dark-except-current', 'click', () => {
    const tab = state.currentTab();
    const host = C.hostnameOf(tab && tab.url);
    if (!host) { ui.toast('Open a website first', 'error'); return; }
    state.updateSettings({ darkSiteExceptions: state.store.get().settings.darkSiteExceptions.concat(host) });
    state.applyDarkSitesAll();
    ui.toast('Website darkening disabled for ' + host);
  });
  on('clear-dark-exceptions', 'click', () => { state.updateSettings({ darkSiteExceptions: [] }); state.applyDarkSitesAll(); });
  on('adblock-update', 'click', async () => {
    const button = document.getElementById('adblock-update');
    if (button) button.disabled = true;
    ui.toast('Downloading safe domain rules...');
    try {
      const result = await window.electronAPI.updateAdblock();
      if (result && result.error) ui.toast(result.error + ' · existing filters remain active', 'error');
      else ui.toast('Filter rules updated');
      await refreshAdblockStatus();
    } catch (err) { ui.toast(err.message || 'Filter update failed', 'error'); }
    finally { if (button) button.disabled = false; }
  });

  async function refreshAccountState() {
    const status = document.getElementById('account-status');
    const email = document.getElementById('account-email');
    const note = document.getElementById('account-note');
    const signInBtn = document.getElementById('account-sign-in');
    if (!window.electronAPI?.accountState) return;
    try {
      const s = await window.electronAPI.accountState();
      const configured = !s || s.configured !== false;
      if (status) {
        if (s && s.signedIn) status.textContent = `Signed in (${s.provider || 'account'})`;
        else if (!configured) status.textContent = 'Configuration required / نیازمند پیکربندی';
        else status.textContent = 'Not signed in';
      }
      if (email) email.textContent = s && s.profile && s.profile.email ? s.profile.email : '—';
      if (note) {
        if (s && s.unavailable) note.textContent = s.unavailable;
        else if (!configured) note.textContent = s.configurationMessage || 'Google sign-in is not configured. Set ASTARIX_GOOGLE_CLIENT_ID or create oauth-config.json with googleClientId. ورود گوگل پیکربندی نشده است.';
        else note.textContent = 'Passkeys/WebAuthn: supported by Chromium for HTTPS websites when the OS authenticator (including Windows Hello where available) is present. Astarix allows WebAuthn permissions only for HTTP(S) origins.';
      }
      if (signInBtn) signInBtn.disabled = !configured || !!(s && s.signedIn);
    } catch (_) {}
  }
  on('account-sign-in', 'click', async () => {
    const btn = document.getElementById('account-sign-in');
    if (btn) btn.disabled = true;
    ui.toast('Opening official Google sign-in...');
    try {
      const r = await window.electronAPI.accountSignInGoogle();
      if (r && r.error) ui.toast(r.error, 'error');
      else ui.toast('Signed in to Google account');
    } catch (err) { ui.toast(err.message || 'Sign-in failed', 'error'); }
    finally { if (btn) btn.disabled = false; await refreshAccountState(); }
  });
  on('account-sign-out', 'click', async () => {
    const btn = document.getElementById('account-sign-out');
    if (btn) btn.disabled = true;
    try {
      const r = await window.electronAPI.accountSignOut();
      if (r && r.error) ui.toast(r.error, 'error');
      else ui.toast('Signed out');
    } catch (err) { ui.toast(err.message || 'Sign-out failed', 'error'); }
    finally { if (btn) btn.disabled = false; await refreshAccountState(); }
  });

  // ── Browsing data ──────────────────────────────────────────
  on('clear-data-confirm', 'click', async () => {
    const storages = [];
    if (document.getElementById('clear-cookies').checked) storages.push('cookies');
    if (document.getElementById('clear-local').checked) storages.push('localstorage');
    if (document.getElementById('clear-indexed').checked) storages.push('indexdb');
    if (document.getElementById('clear-workers').checked) storages.push('serviceworkers');
    if (document.getElementById('clear-other').checked) storages.push('filesystem', 'cachestorage', 'websql', 'shadercache');
    const history = document.getElementById('clear-history').checked;
    const cache = document.getElementById('clear-cache').checked;
    const historyRange = document.getElementById('clear-range').value;
    if (!storages.length && !history && !cache) { ui.toast('Select at least one data category', 'error'); return; }
    const confirmed = window.confirm('Clear the selected browsing data?\n\nWebsite storage and cache are cleared for all time. App history follows the selected range. Extensions, bookmarks and browser settings are not deleted.');
    if (!confirmed) return;
    const button = document.getElementById('clear-data-confirm');
    button.disabled = true;
    // clearStorageData() has no per-origin filter here, so it also wipes this
    // file:// origin. Snapshot Astarix's own keys and put them back: settings
    // (including HTTPS-only/adblock), bookmarks and download metadata must
    // survive a "Clear browsing data" action.
    let appStorage = [];
    try {
      appStorage = Object.keys(localStorage).filter(k => k.startsWith('astarix-'))
        .map(k => [k, localStorage.getItem(k)]);
    } catch (_) {}
    let result;
    try {
      result = await window.electronAPI.clearBrowsingData({ storages, history, cache, historyRange });
    } finally {
      for (const [key, value] of appStorage) {
        try { if (value != null) localStorage.setItem(key, value); } catch (_) {}
      }
    }
    try {
      if (result && result.error) { ui.toast(result.error, 'error'); return; }
      if (history) { state.clearHistory(historyRange); ui.renderHistory(); }
      if (result && result.errors && result.errors.length) ui.toast('Partially completed: ' + result.errors.join('; '), 'error');
      else ui.toast('Selected browsing data cleared');
    } catch (err) { ui.toast(err.message || 'Could not clear browsing data', 'error'); }
    finally { button.disabled = false; }
  });

  // ── Hamburger menu ─────────────────────────────────────────
  dom.menuBtn.addEventListener('click', event => { event.stopPropagation(); panels.toggleMenu(); });
  dom.menuOverlay.addEventListener('click', () => panels.closeMenu());

  const copyCurrentUrl = async () => {
    const tab = state.currentTab();
    const url = tab && tab.url;
    if (!url) { ui.toast('Open a page first', 'error'); return; }
    try {
      const result = await window.electronAPI.copyPageUrl(url);
      ui.toast(result && result.ok ? 'Page address copied' : (result && result.error) || 'Could not copy the address', result && result.ok ? '' : 'error');
    } catch (err) { ui.toast(err.message || 'Could not copy the address', 'error'); }
  };
  const captureScreenshot = async () => {
    const tab = state.currentTab();
    if (!tab || !tab.url) { ui.toast('Open a page first', 'error'); return; }
    try {
      const id = dom.webview.getWebContentsId();
      const result = await window.electronAPI.capturePage(id);
      if (result && result.canceled) return;
      ui.toast(result && result.ok ? 'Screenshot saved' : (result && result.error) || 'Screenshot failed', result && result.ok ? '' : 'error');
    } catch (err) { ui.toast(err.message || 'Screenshot failed', 'error'); }
  };
  const toggleReader = async () => {
    const tab = state.currentTab();
    if (!tab || !tab.url) { ui.toast('Open a page first', 'error'); return; }
    const result = await A.reader.toggle(dom.webview, document.body.classList.contains('light') ? 'light' : 'dark');
    if (result && result.error) ui.toast(result.error, 'error');
    else ui.toast(result.active ? 'Reader Mode on' : 'Returned to the original page');
  };
  const translatePage = async () => {
    const tab = state.currentTab();
    if (!tab || !tab.url) { ui.toast('Open a page first', 'error'); return; }
    const result = A.translation.translate(tab.url, state.store.get().settings);
    if (result.error) { ui.toast(result.error, 'error'); return; }
    if (!window.confirm(result.disclosure + '\n\nContinue to the translation provider?')) return;
    openInNewTab(result.url);
  };
  const importBookmarks = async () => {
    const result = await A.bookmarkIO.importFile();
    if (result && result.canceled) return;
    ui.toast(result && result.ok ? 'Imported ' + result.added + ' bookmarks' : (result && result.error) || 'Import failed', result && result.ok ? '' : 'error');
  };
  const exportBookmarks = async () => {
    const result = await A.bookmarkIO.exportFile();
    if (result && result.canceled) return;
    ui.toast(result && result.ok ? 'Exported ' + result.count + ' bookmarks' : (result && result.error) || 'Export failed', result && result.ok ? '' : 'error');
  };
  let updateResult = null;
  let updateDownloadReady = false;
  const renderUpdateResult = () => {
    const status = document.getElementById('update-status');
    const notes = document.getElementById('update-notes');
    const progress = document.getElementById('update-progress');
    const open = document.getElementById('update-open');
    const dl = document.getElementById('update-download');
    const cancel = document.getElementById('update-cancel');
    const apply = document.getElementById('update-apply');
    if (!status || !notes || !open) return;
    if (progress && !progress.dataset.busy) progress.textContent = '';
    if (!updateResult) { status.textContent = 'Not checked in this session'; notes.textContent = ''; open.classList.add('hidden'); dl?.classList.add('hidden'); cancel?.classList.add('hidden'); apply?.classList.add('hidden'); return; }
    if (updateResult.error) { status.textContent = updateResult.error; notes.textContent = ''; open.classList.add('hidden'); dl?.classList.add('hidden'); cancel?.classList.add('hidden'); apply?.classList.add('hidden'); return; }
    status.textContent = updateResult.updateAvailable
      ? 'Version ' + updateResult.tag + ' is available (current: ' + updateResult.current + ')'
      : 'You are up to date (version ' + updateResult.current + ')';
    notes.textContent = updateResult.notes || 'No release notes were provided.';
    open.classList.toggle('hidden', !updateResult.url);
    dl?.classList.toggle('hidden', !(updateResult.updateAvailable && updateResult.asset && !updateDownloadReady));
    cancel?.classList.add('hidden');
    apply?.classList.toggle('hidden', !updateDownloadReady);
  };
  const checkUpdate = async () => {
    const button = document.getElementById('update-check');
    if (button) button.disabled = true;
    updateDownloadReady = false;
    try {
      updateResult = await window.electronAPI.checkUpdate();
      renderUpdateResult();
      panels.openPanel('about');
    } catch (err) { updateResult = { error: err.message || 'Update check failed' }; renderUpdateResult(); }
    finally { if (button) button.disabled = false; }
  };
  const openRelease = async () => {
    if (!updateResult || !updateResult.url) return;
    try {
      const result = await window.electronAPI.openRelease(updateResult.url);
      if (!result || !result.ok) ui.toast((result && result.error) || 'Could not open the release page', 'error');
    } catch (err) { ui.toast(err.message || 'Could not open the release page', 'error'); }
  };
  on('update-check', 'click', checkUpdate);
  on('update-open', 'click', openRelease);
  on('update-download', 'click', async () => {
    if (!updateResult || !updateResult.asset) return;
    const progress = document.getElementById('update-progress');
    const dl = document.getElementById('update-download');
    const cancel = document.getElementById('update-cancel');
    const apply = document.getElementById('update-apply');
    if (progress) { progress.dataset.busy = '1'; progress.textContent = 'Downloading update...'; }
    dl?.classList.add('hidden');
    cancel?.classList.remove('hidden');
    apply?.classList.add('hidden');
    try {
      const result = await window.electronAPI.updateDownload(updateResult);
      if (progress) delete progress.dataset.busy;
      if (result && result.cancelled) { progress.textContent = 'Download cancelled.'; renderUpdateResult(); return; }
      if (result && result.error) { progress.textContent = result.error; ui.toast(result.error, 'error'); renderUpdateResult(); return; }
      updateDownloadReady = true;
      progress.textContent = 'Update verified (SHA-256: ' + String(result.sha256 || '').slice(0, 16) + '…, signature: ' + (result.signature || 'unknown') + '). Ready to install.';
      cancel?.classList.add('hidden');
      apply?.classList.remove('hidden');
      ui.toast('Update downloaded and verified');
    } catch (err) {
      if (progress) { delete progress.dataset.busy; progress.textContent = err.message || 'Download failed'; }
      renderUpdateResult();
    }
  });
  on('update-cancel', 'click', async () => {
    try { await window.electronAPI.updateCancel(); } catch (_) {}
    const progress = document.getElementById('update-progress');
    if (progress) { delete progress.dataset.busy; progress.textContent = 'Download cancelled.'; }
    renderUpdateResult();
  });
  on('update-apply', 'click', async () => {
    if (!updateDownloadReady) return;
    if (!window.confirm('Install the verified update and restart Astarix?\n\nYour profile data will be preserved. The current executable will be backed up before replacement.')) return;
    const result = await window.electronAPI.updateApply();
    if (result && result.error) ui.toast(result.error, 'error');
  });
  if (window.electronAPI?.onUpdateProgress) {
    window.electronAPI.onUpdateProgress(p => {
      const progress = document.getElementById('update-progress');
      if (!progress) return;
      const received = Number(p.received) || 0;
      const total = Number(p.total) || 0;
      const pct = total ? Math.min(100, Math.round((received / total) * 100)) : 0;
      progress.dataset.busy = '1';
      progress.textContent = total ? `Downloading update… ${pct}% (${(received/1048576).toFixed(1)} / ${(total/1048576).toFixed(1)} MB)` : `Downloading update… ${(received/1048576).toFixed(1)} MB`;
    });
  }
  on('show-metrics', 'click', async () => {
    try {
      const result = await window.electronAPI.performanceMetrics();
      document.getElementById('metrics-value').textContent = result && !result.error
        ? result.memoryMB + ' MB working set · ' + result.privateMB + ' MB private · ' + result.cpuPercent + '% CPU · ' + result.processes + ' processes'
        : (result && result.error) || 'Metrics unavailable';
    } catch (_) { document.getElementById('metrics-value').textContent = 'Metrics unavailable'; }
  });

  // The assistant module is fetched on first use. It stays out of the startup
  // path and never initializes a provider until the user acts.
  function ensureAiPanel() {
    if (A.aiPanel) return Promise.resolve(A.aiPanel);
    return new Promise(resolve => {
      const script = document.createElement('script');
      script.src = 'core/ai-panel.js';
      script.onload = () => resolve(A.aiPanel || null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  // Provider settings are a second lazy module. Neither module contacts a
  // provider during load; both wait for an explicit user action.
  function ensureAiSettings() {
    if (A.aiSettings) return Promise.resolve(A.aiSettings);
    return new Promise(resolve => {
      const script = document.createElement('script');
      script.src = 'core/ai-settings.js';
      script.onload = () => resolve(A.aiSettings || null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }

  async function openAssistant(action, text) {
    const panel = await ensureAiPanel();
    if (!panel) { ui.toast('Assistant is unavailable', 'error'); return; }
    panel.open(action, text);
  }

  const MENU_ACTIONS = {
    newtab: () => state.createTab(),
    reopen: () => {
      const id = state.restoreRecentlyClosed();
      if (id == null) ui.toast('No recently closed tabs');
    },
    bookmarks: () => panels.openPanel('bookmarks'),
    history: () => panels.openPanel('history'),
    downloads: () => panels.openPanel('downloads'),
    extensions: () => panels.openPanel('extensions'),
    privacy: () => panels.openPanel('privacy'),
    'ai-chat': () => openAssistant('ask'),
    'ai-summarize': () => openAssistant('summarize-short'),
    'ai-explain': () => openAssistant('explain'),
    copyurl: copyCurrentUrl,
    screenshot: captureScreenshot,
    reader: toggleReader,
    translate: translatePage,
    'import-bm': importBookmarks,
    'export-bm': exportBookmarks,
    'zoom-in': () => state.zoomBy(1),
    'zoom-out': () => state.zoomBy(-1),
    'zoom-reset': () => state.setZoom(1.0),
    fullscreen: () => window.electronAPI.toggleFullscreen(),
    devtools: () => { dom.webview.focus(); window.electronAPI.openDevTools(); },
    settings: () => panels.openPanel('settings'),
    update: checkUpdate,
    about: () => panels.openPanel('about'),
    exit: () => window.electronAPI.close(),
  };
  const menuActionEls = document.querySelectorAll('#hamburger-menu [data-action]');
  menuActionEls.forEach(item => {
    const activate = () => {
      const action = item.dataset.action;
      panels.closeMenu();
      const fn = MENU_ACTIONS[action];
      if (fn) fn();
    };
    item.addEventListener('click', activate);
    if (item.tagName !== 'BUTTON') {
      item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
      });
    }
  });

  dom.hamburger.addEventListener('keydown', event => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const focusables = Array.from(dom.hamburger.querySelectorAll('[role="menuitem"], .menu-zoom-btn'));
    if (!focusables.length) return;
    const idx = focusables.indexOf(document.activeElement);
    event.preventDefault();
    let next = 0;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = focusables.length - 1;
    else if (event.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % focusables.length;
    else if (event.key === 'ArrowUp') next = idx < 0 ? focusables.length - 1 : (idx - 1 + focusables.length) % focusables.length;
    focusables[next].focus();
  });

  // ── IPC subscriptions ──────────────────────────────────────
  async function refreshAdblockStatus() {
    if (!window.electronAPI?.adblockStatus) return;
    try {
      const status = await window.electronAPI.adblockStatus();
      if (!status || status.error) return;
      state.store.set({ adblockStats: {
        blocked: Number(status.blocked) || 0,
        rules: Number(status.rules) || 0,
        enabled: !!status.enabled,
        source: String(status.source || 'builtin'),
        updatedAt: Number(status.updatedAt) || 0,
      } });
      ui.renderAdblockStatus();
    } catch (_) {}
  }
  if (window.electronAPI) {
    const tabIdByWebContentsId = wcId => {
      if (!Number.isSafeInteger(wcId) || wcId <= 0) return null;
      try {
        if (A.activeWebview && A.activeWebview.getWebContentsId && A.activeWebview.getWebContentsId() === wcId) {
          return state.store.get().activeTabId;
        }
      } catch (_) {}
      try {
        if (dom.webview && dom.webview.getWebContentsId && dom.webview.getWebContentsId() === wcId) {
          return state.store.get().activeTabId;
        }
      } catch (_) {}
      const tabs = state.store.get().tabs;
      for (const tab of tabs) {
        try {
          const el = A.tabpool && A.tabpool.element ? A.tabpool.element(tab.id) : null;
          if (el && el.getWebContentsId && el.getWebContentsId() === wcId) return tab.id;
        } catch (_) {}
      }
      return null;
    };

    if (window.electronAPI.onTabFaviconUpdated) {
      window.electronAPI.onTabFaviconUpdated(payload => {
        if (!payload || !Number.isSafeInteger(payload.webContentsId)) return;
        const favicon = C.sanitizeFavicon ? C.sanitizeFavicon(payload.favicon) : '';
        if (!favicon) return;
        const tabId = tabIdByWebContentsId(payload.webContentsId);
        if (tabId == null) return;
        state.updateTabFavicon(tabId, favicon);
      });
    }

    window.electronAPI.onOpenUrl(url => { if (C.isValidHttpUrl(url)) openInNewTab(url); });
    window.electronAPI.onBrowserShortcut(action => {
      if (action === 'find') openFind();
      else if (action === 'newtab') state.createTab();
      else if (action === 'reopen') state.restoreRecentlyClosed();
      else if (action === 'close' && state.store.get().activeTabId) state.closeTab(state.store.get().activeTabId);
      else if (action === 'omnibox') { dom.omnibox.focus(); dom.omnibox.select(); }
      else if (action === 'reload') dom.webview.reload();
      else if (action === 'bookmark') state.toggleBookmark();
    });
    window.electronAPI.onDownloadStart(d => {
      state.addDownload(d);
      if (!dom.panels.downloads.classList.contains('hidden')) ui.renderDownloads();
    });
    window.electronAPI.onDownloadProgress(d => {
      state.updateDownloadProgress(d);
      if (!dom.panels.downloads.classList.contains('hidden')) ui.renderDownloads();
    });
    window.electronAPI.onDownloadDone(d => {
      state.completeDownload(d);
      if (!dom.panels.downloads.classList.contains('hidden')) ui.renderDownloads();
    });
    window.electronAPI.onAdblockStats(stats => {
      state.store.set({ adblockStats: Object.assign({}, state.store.get().adblockStats, stats) });
      ui.renderAdblockStatus();
    });
    if (window.electronAPI.onAiSelection) {
      window.electronAPI.onAiSelection(selection => {
        const text = selection && typeof selection.text === 'string' ? selection.text.slice(0, 24000) : '';
        if (text.trim()) openAssistant('explain', text);
      });
    }
  }

  // ── Keyboard shortcuts ─────────────────────────────────────
  document.addEventListener('keydown', event => {
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 'f') { event.preventDefault(); openFind(); }
    else if (ctrl && event.shiftKey && event.key.toLowerCase() === 't') { event.preventDefault(); state.restoreRecentlyClosed(); }
    else if (ctrl && event.key.toLowerCase() === 't') { event.preventDefault(); state.createTab(); }
    else if (ctrl && event.key.toLowerCase() === 'w') { event.preventDefault(); if (state.store.get().activeTabId) state.closeTab(state.store.get().activeTabId); }
    else if (ctrl && event.key.toLowerCase() === 'l') { event.preventDefault(); dom.omnibox.focus(); dom.omnibox.select(); }
    else if (ctrl && event.key.toLowerCase() === 'r') { event.preventDefault(); dom.webview.reload(); }
    else if (ctrl && event.key.toLowerCase() === 'd') { event.preventDefault(); state.toggleBookmark(); }
    else if (ctrl && event.shiftKey && event.key.toLowerCase() === 'a') { event.preventDefault(); openAssistant('ask'); }
    else if (ctrl && event.shiftKey && event.key.toLowerCase() === 'i') { event.preventDefault(); window.electronAPI.openDevTools(); }
    else if (event.key === 'F12') { event.preventDefault(); window.electronAPI.openDevTools(); }
    else if (event.key === 'Escape' && !dom.hamburger.classList.contains('hidden')) { event.preventDefault(); panels.closeMenu(); }
    else if (event.key === 'Escape' && findOpen) { event.preventDefault(); closeFind(); }
  });

  // ── Persistence + reactive rendering ───────────────────────
  let sessionTimer = null;
  function scheduleSessionSave() {
    if (!state.store.get().settings.restoreSession) return;
    if (sessionTimer) clearTimeout(sessionTimer);
    sessionTimer = setTimeout(() => {
      sessionTimer = null;
      if (window.electronAPI?.saveSession) window.electronAPI.saveSession(state.sessionSnapshot());
    }, 700);
  }
  A.app = {
    async prepareClose() {
      if (sessionTimer) { clearTimeout(sessionTimer); sessionTimer = null; }
      if (window.electronAPI?.saveSessionNow) {
        try { await window.electronAPI.saveSessionNow(state.sessionSnapshot()); } catch (_) {}
      }
      return true;
    },
  };
  window.addEventListener('pagehide', () => {
    if (window.electronAPI?.saveSession) window.electronAPI.saveSession(state.sessionSnapshot());
  });

  let lastTabsSig = '';
  let lastBookmarksSig = '';
  let lastHistorySig = '';
  let lastActiveTab = null;
  state.store.subscribe(st => {
    const tabsSig = st.tabs.map(t => `${t.id}:${t.url}:${t.title}:${t.pinned ? 1 : 0}:${t.favicon || ''}`).join('|') + '#' + st.activeTabId;
    if (tabsSig !== lastTabsSig) {
      lastTabsSig = tabsSig;
      ui.renderTabsBar();
      const active = state.currentTab();
      updateSecurityBadge(active && active.url);
      scheduleSessionSave();
    }
    if (st.activeTabId !== lastActiveTab) {
      lastActiveTab = st.activeTabId;
      closeFind();
    }
    const historySig = st.history.map(h => h.url + h.time + ':' + (h.favicon || '') + ':' + (h.title || '')).join('|');
    if (historySig !== lastHistorySig) {
      lastHistorySig = historySig;
      ui.renderRecent();
    }
    const bookmarksSig = st.settings.showBookmarksBar + ':' + st.bookmarks.map(b => b.url + ':' + b.title + ':' + (b.folderPath || []).join('/') + ':' + (b.favicon || '')).join('|');
    if (bookmarksSig !== lastBookmarksSig) {
      lastBookmarksSig = bookmarksSig;
      ui.renderBookmarksBar();
      ui.renderNtpShortcuts();
      state.updateBookmarkBtn((state.currentTab() || {}).url);
      if (!dom.panels.bookmarks.classList.contains('hidden')) ui.renderBookmarks();
    }
  });

  // ── Boot ───────────────────────────────────────────────────
  async function boot() {
    // Give every settings control an accessible name from its row label.
    document.querySelectorAll('#settings-panel .setting-row').forEach(row => {
      const label = row.querySelector('span');
      const control = row.querySelector('input,select,button');
      if (label && control && !control.getAttribute('aria-label')) {
        control.setAttribute('aria-label', label.textContent.trim().slice(0, 80));
      }
    });
    // Wire the Chrome Web Store controls even if a later await stalls.
    if (A.store && A.store.bind) A.store.bind();
    const date = document.getElementById('ntp-date');
    if (date) date.textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date());
    ui.renderNtpShortcuts();
    ui.renderRecent();
    ui.renderBookmarksBar();
    ui.initBookmarkManager();
    state.applySettings();
    state.watchSystemTheme();
    state.syncMemorySaver();
    renderUpdateResult();
    await refreshAdblockStatus();
    await refreshAccountState();

    const settings = state.store.get().settings;
    let restored = 0;
    if (settings.restoreSession && settings.startup === 'session' && window.electronAPI?.getSession) {
      try {
        const snapshot = await window.electronAPI.getSession();
        restored = state.restoreSession(snapshot);
      } catch (_) {}
    }
    if (!restored) {
      if (settings.startup === 'homepage' && settings.homepage) {
        const id = state.createTab();
        if (id != null) state.navigate(settings.homepage, id);
      } else state.createTab();
    }
    if (settings.keepTabs) state.applyKeepTabs(true);
    ui.renderTabsBar();
    ui.renderBookmarksBar();
    if (settings.aiPanelOpen) ensureAiPanel().then(panel => panel && panel.open());
  }

  boot().catch(err => {
    console.error('Boot failed:', err);
    if (!state.store.get().tabs.length) state.createTab();
    ui.renderTabsBar();
  });
})(window.Astarix);
