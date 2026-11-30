// ─────────────────────────────────────────────────────────────
// Panels & menu — open/close orchestration. Keeps exactly one
// side panel visible at a time and hides the overlay when idle.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  const dom = A.dom;

  const RENDERERS = {
    history: () => A.ui.renderHistory(),
    downloads: () => A.ui.renderDownloads(),
    bookmarks: () => A.ui.renderBookmarks(),
    extensions: () => A.ui.renderExtensions(),
    settings: () => A.ui.renderSettings(),
  };

  // Rows are rebuilt from the store whenever a panel opens, so there is no
  // reason to keep them in the DOM while it is closed.
  function releasePanelContents() {
    const lists = dom.lists;
    Object.keys(lists).forEach(key => {
      const host = lists[key];
      if (host) host.textContent = '';
    });
  }

  function openPanel(name) {
    closeMenu();
    const panel = dom.panels[name];
    if (!panel) return;
    // Render lazily on open (keeps idle DOM small on weak devices).
    if (RENDERERS[name]) RENDERERS[name]();
    Object.keys(dom.panels).forEach(k => dom.panels[k].classList.add('hidden'));
    panel.classList.remove('hidden');
    dom.panelOverlay.classList.remove('hidden');
  }

  function closePanel() {
    Object.keys(dom.panels).forEach(k => dom.panels[k].classList.add('hidden'));
    dom.panelOverlay.classList.add('hidden');
    releasePanelContents();
  }

  function positionMenu() {
    const chrome = document.getElementById('chrome');
    const bar = dom.bmBar;
    const top = (chrome ? chrome.offsetHeight : 72) + (bar && !bar.classList.contains('hidden') ? bar.offsetHeight : 0) + 6;
    dom.hamburger.style.top = top + 'px';
    // A dynamic top (find bar / bookmarks bar) needs a matching max height,
    // otherwise the lower menu items are clipped off-screen.
    dom.hamburger.style.maxHeight = Math.max(120, window.innerHeight - top - 12) + 'px';
  }

  function toggleMenu() {
    positionMenu();
    const show = dom.hamburger.classList.contains('hidden');
    dom.hamburger.classList.toggle('hidden', !show);
    dom.menuOverlay.classList.toggle('hidden', !show);
    if (dom.menuBtn) dom.menuBtn.setAttribute('aria-expanded', show ? 'true' : 'false');
    if (show) {
      const first = dom.hamburger.querySelector('[role="menuitem"], .menu-zoom-btn');
      if (first) first.focus();
    } else if (dom.menuBtn) {
      dom.menuBtn.focus();
    }
  }

  function closeMenu() {
    const wasOpen = !dom.hamburger.classList.contains('hidden');
    dom.hamburger.classList.add('hidden');
    dom.menuOverlay.classList.add('hidden');
    if (dom.menuBtn) dom.menuBtn.setAttribute('aria-expanded', 'false');
    if (wasOpen && dom.menuBtn) dom.menuBtn.focus();
  }

  function applyZoom() {
    const zoom = A.state.store.get().zoom;
    try { dom.webview.setZoomFactor(zoom); } catch (_) {}
    const zoomBtn = document.querySelector('#hamburger-menu [data-action="zoom-reset"]');
    if (zoomBtn) {
      const pct = Math.round((Number(zoom) || 1) * 100) + '%';
      zoomBtn.textContent = pct;
      zoomBtn.setAttribute('aria-label', 'Reset zoom to ' + pct);
    }
  }

  A.panels = { openPanel, closePanel, toggleMenu, closeMenu, applyZoom, releasePanelContents };
  A.applyZoom = applyZoom;
})(window.Astarix);