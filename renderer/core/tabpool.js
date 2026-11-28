// ─────────────────────────────────────────────────────────────
// Optional keep-alive pool. Off by default and hard-capped by the
// user setting (1–3). Evicted guests are stopped and removed, so
// memory can never grow with the total number of open tabs.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  const live = new Map();

  function enabled() {
    return !!A.state.store.get().settings.keepTabs;
  }

  function makeElement(tabId) {
    const el = document.createElement('webview');
    el.className = 'tab-slot';
    // Never set allowpopups. Main-process attachment policy is authoritative.
    if (A.wireWebview) A.wireWebview(el, tabId);
    const ntp = document.getElementById('ntp');
    document.getElementById('content').insertBefore(el, ntp || null);
    return el;
  }

  function showOnly(tabId) {
    live.forEach((entry, id) => {
      const active = id === tabId;
      entry.el.classList.toggle('active', active);
      entry.el.style.display = active ? '' : 'none';
    });
  }

  // While the pool owns the visible page the base guest must not keep a live
  // renderer around; it is parked on about:blank instead of merely hidden.
  function parkBase() {
    const base = A.dom.baseWebview;
    if (!base) return;
    base.classList.remove('active');
    try { base.stop(); } catch (_) {}
    try {
      const pending = base.loadURL('about:blank');
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (_) {}
  }

  function activate(tab) {
    if (!enabled() || !tab || !tab.url) return false;
    let entry = live.get(tab.id);
    if (!entry) {
      entry = { el: makeElement(tab.id), attemptedUrl: '', usedAt: Date.now() };
      live.set(tab.id, entry);
    }
    entry.usedAt = Date.now();
    A.activeWebview = entry.el;
    parkBase();
    A.dom.ntp.classList.remove('active');
    showOnly(tab.id);

    if (entry.attemptedUrl !== tab.url) {
      noteNavigation(tab.id, tab.url);
      try {
        const pending = entry.el.loadURL(tab.url);
        if (pending && typeof pending.catch === 'function') {
          pending.catch(() => {
            // A failed load must be retried the next time the tab is shown.
            const current = live.get(tab.id);
            if (current && current.attemptedUrl === tab.url) current.attemptedUrl = '';
          });
        }
      } catch (_) {
        entry.el.src = tab.url;
      }
    }
    A.state.notifyActiveWebview();
    evictIfNeeded();
    return true;
  }

  function evictIfNeeded() {
    const cap = Math.max(1, Math.min(A.config.LIMITS.MAX_LIVE_TABS, A.state.store.get().settings.keepAliveCap));
    while (live.size > cap) {
      let oldestId = null;
      let oldest = Infinity;
      live.forEach((entry, id) => {
        if (id === A.state.store.get().activeTabId) return;
        if (entry.usedAt < oldest) { oldest = entry.usedAt; oldestId = id; }
      });
      if (oldestId === null) break;
      release(oldestId);
    }
  }

  function release(tabId) {
    const entry = live.get(tabId);
    if (!entry) return;
    try { entry.el.stop(); } catch (_) {}
    try { entry.el.remove(); } catch (_) {}
    live.delete(tabId);
    if (A.activeWebview === entry.el) A.activeWebview = null;
  }

  function releaseAll() {
    Array.from(live.keys()).forEach(release);
    A.activeWebview = null;
  }

  function hideAll() {
    live.forEach(entry => {
      entry.el.classList.remove('active');
      entry.el.style.display = 'none';
    });
  }

  function noteNavigation(tabId, url) {
    const entry = live.get(tabId);
    if (!entry) return;
    entry.attemptedUrl = url;
    entry.usedAt = Date.now();
  }

  function has(tabId) { return live.has(tabId); }
  function element(tabId) { const entry = live.get(tabId); return entry ? entry.el : null; }
  function count() { return live.size; }

  A.tabpool = { activate, release, releaseAll, hideAll, evictIfNeeded, noteNavigation, has, element, count, enabled };
})(window.Astarix);
