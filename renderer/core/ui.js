// ─────────────────────────────────────────────────────────────
// View layer — pure render functions. Each one rebuilds a small
// subtree with RN primitives; nothing else in the app touches
// the DOM structure. Subscribing to the store keeps lists in
// sync with one-way data flow.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  const C = A.config;
  const S = () => A.state.store;

  // One outline icon set (1.6 stroke, 16px) for every generated row.
  // Paths are static constants; no imported or user text ever becomes markup.
  const ICON_PATHS = {
    globe: ['M10 3.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z', 'M3.5 10h13', 'M10 3.5c2 2 2 11 0 13', 'M10 3.5c-2 2-2 11 0 13'],
    bookmark: ['M5 3.5h10v13l-5-3-5 3z'],
    puzzle: ['M3.5 3.5h5v5h-5z', 'M11.5 3.5h5v5h-5z', 'M3.5 11.5h5v5h-5z', 'M14 11.5v5', 'M11.5 14h5'],
    download: ['M10 3v9', 'M6.5 8.5 10 12l3.5-3.5', 'M4 16h12'],
    check: ['M4.5 10.5 8 14l7.5-8'],
    pause: ['M7 5v10', 'M13 5v10'],
    alert: ['M10 6v5', 'M10 14v.5', 'M10 3.5 17 16H3z'],
  };
  function createIcon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.4');
    svg.setAttribute('stroke-linecap', 'square');
    svg.setAttribute('stroke-linejoin', 'miter');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICON_PATHS[name] || ICON_PATHS.globe) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    return svg;
  }

  function hostMonogram(url, fallback) {
    const host = C.hostnameOf(url || '').replace(/^www\./, '');
    const first = host[0] || '';
    // IP hosts and localhost should not produce a digit monogram.
    return (/[a-z]/i.test(first) ? first : 'A').toUpperCase();
  }

  // ── Tabs ───────────────────────────────────────────────────
  function renderTab(tab) {
    const div = document.createElement('div');
    div.className = 'tab' + (tab.id === A.state.store.get().activeTabId ? ' active' : '') + (tab.pinned ? ' pinned' : '');
    div.dataset.tabId = tab.id;
    if (tab.pinned) div.title = tab.title || 'Pinned tab';

    const icon = document.createElement('div');
    icon.className = 'tab-icon';
    const monogram = hostMonogram(tab.url, tab.title);
    const favicon = C.sanitizeFavicon ? C.sanitizeFavicon(tab.favicon) : '';
    if (favicon) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.alt = '';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.src = favicon;
      img.addEventListener('error', () => {
        icon.textContent = monogram;
      }, { once: true });
      icon.appendChild(img);
    } else {
      icon.textContent = monogram;
    }

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.title || 'New Tab';

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.title = 'Close tab';
    close.setAttribute('aria-label', 'Close tab');
    const closeIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    closeIcon.setAttribute('viewBox', '0 0 12 12');
    closeIcon.setAttribute('width', '12');
    closeIcon.setAttribute('height', '12');
    closeIcon.setAttribute('fill', 'none');
    closeIcon.setAttribute('stroke', 'currentColor');
    closeIcon.setAttribute('stroke-width', '1.6');
    closeIcon.setAttribute('stroke-linecap', 'round');
    closeIcon.setAttribute('aria-hidden', 'true');
    const closePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    closePath.setAttribute('d', 'M3 3l6 6M9 3 3 9');
    closeIcon.appendChild(closePath);
    close.appendChild(closeIcon);

    div.appendChild(icon);
    div.appendChild(title);
    div.appendChild(close);
    return div;
  }

  let tabMenuEl = null;
  let tabMenuTimer = null;
  function dismissTabMenu() {
    if (tabMenuTimer) { clearTimeout(tabMenuTimer); tabMenuTimer = null; }
    // Always detach, even if the element was already removed: otherwise a
    // pending setTimeout can leave an orphan listener on document.
    document.removeEventListener('click', dismissTabMenu);
    if (!tabMenuEl) return;
    tabMenuEl.remove();
    tabMenuEl = null;
  }

  function showTabMenu(ev, tab) {
    dismissTabMenu();
    tabMenuEl = document.createElement('div');
    tabMenuEl.className = 'ctx-menu';
    const item = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', (event) => {
        event.stopPropagation();
        dismissTabMenu();
        fn();
      });
      tabMenuEl.appendChild(b);
    };
    item(tab.pinned ? 'Unpin tab' : 'Pin tab', () => A.state.setPinned(tab.id, !tab.pinned));
    item('Duplicate tab', () => A.state.duplicateTab(tab.id));
    item('Close tab', () => A.state.closeTab(tab.id));
    item('Close other tabs', () => A.state.closeOtherTabs(tab.id));
    item('Close tabs to the right', () => A.state.closeTabsToTheRight(tab.id));
    tabMenuEl.style.left = Math.max(4, Math.min(ev.clientX, window.innerWidth - 190)) + 'px';
    tabMenuEl.style.top = Math.max(4, Math.min(ev.clientY, window.innerHeight - 190)) + 'px';
    document.body.appendChild(tabMenuEl);
    tabMenuTimer = setTimeout(() => {
      tabMenuTimer = null;
      document.addEventListener('click', dismissTabMenu, { once: true });
    }, 0);
  }

  function renderTabsBar() {
    dismissTabMenu();
    const bar = A.dom.tabsBar;
    bar.textContent = '';
    const sorted = A.state.visibleTabs ? A.state.visibleTabs() : A.state.store.get().tabs.slice();
    const frag = document.createDocumentFragment();
    sorted.forEach(tab => {
      const node = renderTab(tab);
      node.addEventListener('click', (e) => {
        if (!e.target.closest('.tab-close')) A.state.activateTab(tab.id);
      });
      node.querySelector('.tab-close').addEventListener('click', (e) => {
        e.stopPropagation();
        A.state.closeTab(tab.id);
      });
      node.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        showTabMenu(e, tab);
      });
      frag.appendChild(node);
    });
    bar.appendChild(frag);
  }

  function updateTabTitleView(tabId, title) {
    const el = document.querySelector(`.tab[data-tab-id="${tabId}"]`);
    if (!el) return;
    const t = String(title || '').slice(0, C.LIMITS.MAX_TITLE);
    el.querySelector('.tab-title').textContent = t;
    const tab = A.state.store.get().tabs.find(item => item.id === tabId);
    const icon = el.querySelector('.tab-icon');
    const favicon = C.sanitizeFavicon ? C.sanitizeFavicon(tab && tab.favicon) : '';
    if (icon.querySelector('img.tab-favicon')) return;
    if (favicon) {
      icon.textContent = '';
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.alt = '';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.src = favicon;
      img.addEventListener('error', () => { icon.textContent = hostMonogram(tab && tab.url, t); }, { once: true });
      icon.appendChild(img);
      return;
    }
    icon.textContent = hostMonogram(tab && tab.url, t);
  }

  // ── New Tab shortcuts ──────────────────────────────────────
  function renderNtpShortcuts() {
    const host = A.dom.ntpShortcuts;
    const st = A.state.store.get();
    const items = st.bookmarks.length > 0 ? st.bookmarks.slice(0, 8) : C.DEFAULT_SHORTCUTS;

    // Mount each shortcut as a direct child so the flex layout is intact.
    const frag = document.createDocumentFragment();
    items.forEach(s => {
      const label = (s.title || s.label || s.url || '?');
      const btn = document.createElement('button');
      btn.className = 'shortcut';
      btn.dataset.url = s.url;
      btn.innerHTML = '<div class="sc-icon"></div><span class="sc-label"></span>';
      btn.querySelector('.sc-icon').textContent = hostMonogram(s.url, label);
      btn.querySelector('.sc-label').textContent = label.slice(0, C.LIMITS.MAX_TITLE);
      btn.addEventListener('click', () => A.state.navigate(s.url, A.state.createTab()));
      frag.appendChild(btn);
    });
    host.textContent = '';
    host.appendChild(frag);
  }

  // ── New Tab recent pages ───────────────────────────────────
  function renderRecent() {
    const host = document.getElementById('ntp-recent-list');
    const count = document.getElementById('ntp-recent-count');
    const freqCount = document.getElementById('ntp-freq-count');
    const shortcuts = A.dom.ntpShortcuts;
    if (freqCount && shortcuts) freqCount.textContent = String(shortcuts.children.length).padStart(2, '0');
    if (!host) return;
    const items = (A.state.store.get().history || []).slice(0, 6);
    if (count) count.textContent = String(items.length).padStart(2, '0');
    host.textContent = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'ntp-empty';
      empty.textContent = 'No recent pages yet';
      host.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    items.forEach(item => {
      const button = document.createElement('button');
      button.className = 'recent-row';
      button.dataset.url = item.url;
      const icon = document.createElement('span');
      icon.className = 'recent-icon';
      const favicon = C.sanitizeFavicon ? C.sanitizeFavicon(item.favicon) : '';
      const monogram = hostMonogram(item.url, item.title);
      if (favicon) {
        const img = document.createElement('img');
        img.className = 'recent-favicon';
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.src = favicon;
        img.addEventListener('error', () => { icon.textContent = monogram; icon.classList.add('recent-icon-fallback'); }, { once: true });
        icon.appendChild(img);
      } else {
        icon.textContent = monogram;
        icon.classList.add('recent-icon-fallback');
      }
      const main = document.createElement('span');
      main.className = 'recent-main';
      const host = C.hostnameOf(item.url) || item.url;
      const rawTitle = (item.title || '').trim();
      const readableTitle = rawTitle && rawTitle !== item.url ? rawTitle : host;
      const title = document.createElement('span');
      title.className = 'recent-title';
      title.textContent = readableTitle;
      const sub = document.createElement('span');
      sub.className = 'recent-host';
      sub.textContent = host;
      main.appendChild(title);
      main.appendChild(sub);
      button.appendChild(icon);
      button.appendChild(main);
      button.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey) { openBookmark(item.url, 'new-tab'); return; }
        openBookmark(item.url, 'current');
      });
      button.addEventListener('auxclick', (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        openBookmark(item.url, 'new-tab');
      });
      frag.appendChild(button);
    });
    host.appendChild(frag);
  }

  // ── Bookmarks bar ──────────────────────────────────────────
  function renderBookmarksBar() {
    const bar = A.dom.bmBar;
    if (!bar) return;
    const st = A.state.store.get();
    const list = st.bookmarks.slice(0, 40);
    bar.textContent = '';
    if (!list.length || !st.settings.showBookmarksBar) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const frag = document.createDocumentFragment();
    let lastFolder = '';
    list.forEach(b => {
      const folder = (b.folderPath || ['Bookmarks bar']).join(' / ');
      if (folder !== lastFolder) {
        const label = document.createElement('span');
        label.className = 'bm-folder';
        label.textContent = folder;
        frag.appendChild(label);
        lastFolder = folder;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bm-item';
      btn.title = b.url;
      const fav = bookmarkFavicon(b);
      if (fav) {
        const img = document.createElement('img');
        img.className = 'bm-bar-favicon';
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.src = fav;
        img.addEventListener('error', () => img.remove(), { once: true });
        btn.appendChild(img);
      }
      const text = document.createElement('span');
      text.textContent = (b.title || b.url).slice(0, 60);
      btn.appendChild(text);
      btn.addEventListener('click', () => openBookmark(b.url, 'current'));
      btn.addEventListener('auxclick', e => {
        if (e.button !== 1) return;
        openBookmark(b.url, 'new-tab');
      });
      btn.addEventListener('contextmenu', e => {
        e.preventDefault();
        e.stopPropagation();
        showBookmarkContextMenu(e, b);
      });
      frag.appendChild(btn);
    });
    bar.appendChild(frag);
  }

  // ── Panel list renderers (textContent = no HTML injection) ─
  function row(icon, title, subtitle, onClick) {
    const div = document.createElement('div');
    div.className = icon.rowCls || 'history-item';

    const ic = document.createElement('div');
    ic.className = icon.cls || 'hi-icon';
    if (icon.name) ic.appendChild(createIcon(icon.name));
    else ic.textContent = icon.text || '';

    const info = document.createElement('div');
    info.className = 'hi-info';

    const t = document.createElement('div');
    t.className = icon.titleCls || 'hi-title';
    t.textContent = title;

    const s = document.createElement('div');
    s.className = icon.subCls || 'hi-url';
    s.textContent = subtitle;

    info.appendChild(t);
    info.appendChild(s);
    div.appendChild(ic);
    div.appendChild(info);
    if (onClick) div.addEventListener('click', onClick);
    return div;
  }

  function emptyState(host, msg) {
    host.textContent = '';
    const d = document.createElement('div');
    d.className = 'panel-empty';
    d.textContent = msg;
    host.appendChild(d);
  }

  function renderHistory() {
    const host = A.dom.lists.history;
    const list = A.state.store.get().history;
    if (!list.length) return emptyState(host, 'No history yet');
    host.textContent = '';
    list.forEach(item => {
      host.appendChild(row({ name: 'globe' }, item.title, item.url, () => {
        A.panels.closePanel();
        A.state.navigate(item.url, A.state.store.get().activeTabId || A.state.createTab());
      }));
    });
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderDownloads() {
    const host = A.dom.lists.downloads;
    const list = A.state.store.get().downloads;
    if (!list.length) return emptyState(host, 'No downloads yet');
    host.textContent = '';
    list.forEach(d => {
      const div = document.createElement('div');
      div.className = 'download-item dl-row';
      const ic = document.createElement('div');
      ic.className = 'di-icon';
      const iconName = d.completed ? 'check'
        : (d.state === 'cancelled' || d.state === 'interrupted') ? 'alert'
          : d.paused ? 'pause' : 'download';
      ic.appendChild(createIcon(iconName));
      ic.title = iconName;
      const info = document.createElement('div');
      info.className = 'hi-info';
      const name = document.createElement('div');
      name.className = 'di-name';
      name.textContent = d.filename;
      const status = document.createElement('div');
      status.className = 'di-status';
      const pct = d.total > 0 ? Math.max(0, Math.min(100, Math.round((d.received / d.total) * 100))) : 0;
      if (d.completed) status.textContent = 'Completed' + (d.total ? ' · ' + formatBytes(d.total) : '');
      else if (d.state === 'cancelled') status.textContent = 'Cancelled';
      else if (d.state === 'interrupted') status.textContent = 'Interrupted · metadata only';
      else if (d.paused) status.textContent = 'Paused · ' + formatBytes(d.received);
      else status.textContent = (d.total ? pct + '% · ' : '') + formatBytes(d.received) + (d.total ? ' / ' + formatBytes(d.total) : '');
      const bar = document.createElement('div');
      bar.className = 'dl-bar';
      const fill = document.createElement('div');
      fill.className = 'dl-fill' + (d.paused ? ' paused' : '');
      fill.style.width = (d.completed ? 100 : pct) + '%';
      bar.appendChild(fill);
      info.appendChild(name);
      info.appendChild(status);
      info.appendChild(bar);

      const actions = document.createElement('div');
      actions.className = 'dl-actions';
      const mk = (label, action, title) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dl-btn';
        button.textContent = label;
        if (title) button.title = title;
        button.addEventListener('click', async ev => {
          ev.stopPropagation();
          button.disabled = true;
          const result = await A.state.downloadAction(action, d.id);
          if (result && result.error) toast(result.error, 'error');
          if (!A.dom.panels.downloads.classList.contains('hidden')) renderDownloads();
        });
        actions.appendChild(button);
      };
      if (d.active) {
        if (d.paused) mk('Resume', 'resume');
        else mk('Pause', 'pause');
        mk('✕', 'cancel', 'Cancel download');
      }
      if (d.available) {
        mk('Show', 'reveal', 'Show in folder');
        if (d.completed) mk('Open', 'open', 'Open with the default app');
      }
      div.appendChild(ic);
      div.appendChild(info);
      div.appendChild(actions);
      host.appendChild(div);
    });
  }

  let bmSearch = '';
  let bmDragUrl = '';

  function bookmarkFavicon(b) {
    const direct = C.sanitizeFavicon ? C.sanitizeFavicon(b.favicon) : '';
    if (direct) return direct;
    const hist = (A.state.store.get().history || []).find(h => h.url === b.url);
    return C.sanitizeFavicon ? C.sanitizeFavicon(hist && hist.favicon) : '';
  }

  function openBookmark(url, mode) {
    const st = A.state.store.get();
    if (mode === 'new-tab') {
      const id = A.state.createTab();
      if (id != null) A.state.navigate(url, id);
      return;
    }
    if (st.activeTabId) A.state.navigate(url, st.activeTabId);
    else {
      const id = A.state.createTab();
      if (id != null) A.state.navigate(url, id);
    }
  }

  function showBookmarkContextMenu(ev, b) {
    dismissTabMenu();
    tabMenuEl = document.createElement('div');
    tabMenuEl.className = 'ctx-menu';
    const item = (label, fn, danger) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      if (danger) btn.style.color = 'var(--danger)';
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        dismissTabMenu();
        fn();
      });
      tabMenuEl.appendChild(btn);
    };
    item('Open', () => { A.panels.closePanel(); openBookmark(b.url, 'current'); });
    item('Open in new tab', () => openBookmark(b.url, 'new-tab'));
    item('Edit', () => A.ui.openBookmarkEditor(b.url));
    item('Copy URL', async () => {
      try {
        const r = await window.electronAPI.copyPageUrl(b.url);
        toast(r && r.ok ? 'Bookmark URL copied' : (r && r.error) || 'Could not copy URL', r && r.ok ? '' : 'error');
      } catch (err) { toast(err.message || 'Could not copy URL', 'error'); }
    });
    item('Delete', () => A.ui.confirmDeleteBookmark(b.url, b.title), true);
    tabMenuEl.style.left = Math.max(4, Math.min(ev.clientX, window.innerWidth - 210)) + 'px';
    tabMenuEl.style.top = Math.max(4, Math.min(ev.clientY, window.innerHeight - 220)) + 'px';
    document.body.appendChild(tabMenuEl);
    tabMenuTimer = setTimeout(() => { tabMenuTimer = null; document.addEventListener('click', dismissTabMenu, { once: true }); }, 0);
  }

  function renderBookmarks() {
    const host = A.dom.lists.bookmarks;
    if (!host) return;
    const st = A.state.store.get();
    const query = bmSearch.trim().toLowerCase();
    const all = st.bookmarks || [];
    const filtered = query ? all.filter(b => {
      const hay = ((b.title || '') + ' ' + (b.url || '') + ' ' + (b.folderPath || []).join(' ')).toLowerCase();
      return hay.includes(query);
    }) : all;
    host.textContent = '';
    if (!filtered.length) return emptyState(host, query ? 'No bookmarks match your search' : 'No bookmarks yet');

    const groups = new Map();
    for (const b of filtered) {
      const folder = (b.folderPath && b.folderPath.length ? b.folderPath : ['Bookmarks bar']).join(' / ');
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push(b);
    }

    const frag = document.createDocumentFragment();
    for (const [folder, items] of groups) {
      const group = document.createElement('section');
      group.className = 'bm-group';
      group.dataset.folder = folder;
      const head = document.createElement('div');
      head.className = 'bm-group-head';
      const label = document.createElement('span');
      label.textContent = folder;
      head.appendChild(label);
      if (folder !== 'Bookmarks bar') {
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.textContent = 'Rename';
        renameBtn.addEventListener('click', () => A.ui.renameBookmarkFolder(folder));
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => A.ui.deleteBookmarkFolder(folder));
        head.appendChild(renameBtn);
        head.appendChild(delBtn);
      }
      group.appendChild(head);

      items.forEach(b => {
        const rowEl = document.createElement('div');
        rowEl.className = 'bm-row';
        rowEl.draggable = true;
        rowEl.tabIndex = 0;
        rowEl.dataset.url = b.url;

        const icon = document.createElement('div');
        icon.className = 'bm-favicon';
        const fav = bookmarkFavicon(b);
        const mono = hostMonogram(b.url, b.title);
        if (fav) {
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          img.src = fav;
          img.addEventListener('error', () => { icon.textContent = mono; }, { once: true });
          icon.appendChild(img);
        } else {
          icon.textContent = mono;
        }

        const info = document.createElement('div');
        info.className = 'bm-info';
        const t = document.createElement('div');
        t.className = 'bm-title';
        t.textContent = b.title || b.url;
        const u = document.createElement('div');
        u.className = 'bm-url';
        u.textContent = b.url;
        info.appendChild(t); info.appendChild(u);

        const actions = document.createElement('div');
        actions.className = 'bm-actions';
        const mkAction = (label, title, cls, fn) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bm-action' + (cls ? ' ' + cls : '');
          btn.title = title;
          btn.setAttribute('aria-label', title);
          btn.textContent = label;
          btn.addEventListener('click', e => { e.stopPropagation(); fn(); });
          actions.appendChild(btn);
        };
        mkAction('↗', 'Open in new tab', '', () => openBookmark(b.url, 'new-tab'));
        mkAction('✎', 'Edit bookmark', '', () => A.ui.openBookmarkEditor(b.url));
        mkAction('🗑', 'Delete bookmark', 'danger', () => A.ui.confirmDeleteBookmark(b.url, b.title));

        rowEl.appendChild(icon);
        rowEl.appendChild(info);
        rowEl.appendChild(actions);

        rowEl.addEventListener('click', () => { A.panels.closePanel(); openBookmark(b.url, 'current'); });
        rowEl.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); A.panels.closePanel(); openBookmark(b.url, 'current'); }
          if (e.key === 'Delete') { e.preventDefault(); A.ui.confirmDeleteBookmark(b.url, b.title); }
        });
        rowEl.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); showBookmarkContextMenu(e, b); });

        rowEl.addEventListener('dragstart', e => {
          bmDragUrl = b.url;
          rowEl.classList.add('dragging');
          try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.url); } catch (_) {}
        });
        rowEl.addEventListener('dragend', () => { bmDragUrl = ''; rowEl.classList.remove('dragging'); host.querySelectorAll('.drop-before,.drop-after').forEach(n => n.classList.remove('drop-before','drop-after')); });
        rowEl.addEventListener('dragover', e => {
          if (!bmDragUrl || bmDragUrl === b.url) return;
          e.preventDefault();
          const rect = rowEl.getBoundingClientRect();
          const before = (e.clientY - rect.top) < rect.height / 2;
          rowEl.classList.toggle('drop-before', before);
          rowEl.classList.toggle('drop-after', !before);
        });
        rowEl.addEventListener('dragleave', () => rowEl.classList.remove('drop-before','drop-after'));
        rowEl.addEventListener('drop', e => {
          e.preventDefault();
          rowEl.classList.remove('drop-before','drop-after');
          const src = bmDragUrl || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : '');
          if (!src || src === b.url) return;
          const rect = rowEl.getBoundingClientRect();
          const before = (e.clientY - rect.top) < rect.height / 2;
          A.state.reorderBookmark(src, b.url, before ? 'before' : 'after');
          renderBookmarks(); renderBookmarksBar(); renderNtpShortcuts();
        });

        group.appendChild(rowEl);
      });
      frag.appendChild(group);
    }
    host.appendChild(frag);
  }

  // Store extensions carry an id so they can be removed later.
  function renderStoreExtensions() {
    const host = A.dom.lists.extensions;
    const local = A.state.store.get().extensions;
    const store = A.state.store.get().storeExtensions || [];
    if (!local.length && !store.length) return emptyState(host, 'No extensions loaded');

    host.textContent = '';

    store.forEach(e => {
      const div = document.createElement('div');
      div.className = 'ext-row';

      const ic = document.createElement('div');
      ic.className = 'hi-icon';
      ic.appendChild(createIcon('puzzle'));

      const info = document.createElement('div');
      info.className = 'hi-info';

      const name = document.createElement('div');
      name.className = 'hi-title';
      name.textContent = e.name;

      const meta = document.createElement('div');
      meta.className = 'ext-meta';
      const bits = [];
      if (e.version) bits.push('v' + e.version);
      if (e.hosts && e.hosts.length) bits.push(e.hosts.join(', '));
      if (e.permissions && e.permissions.length) bits.push(e.permissions.join(', '));
      meta.textContent = bits.length ? bits.join('  •  ') : 'Chrome Web Store';

      info.appendChild(name);
      info.appendChild(meta);

      const rm = document.createElement('button');
      rm.className = 'ext-remove';
      rm.textContent = 'Remove';
      rm.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        rm.disabled = true;
        rm.textContent = '...';
        const res = await A.store.remove(e.id);
        if (res && res.error) { rm.disabled = false; rm.textContent = 'Remove'; return; }
      });

      div.appendChild(ic);
      div.appendChild(info);
      div.appendChild(rm);
      host.appendChild(div);
    });

    local.forEach(e => {
      host.appendChild(row({ name: 'puzzle' }, e.name, e.path));
    });
  }

  function renderExtensions() {
    renderStoreExtensions();
  }

  // ── Settings form sync ─────────────────────────────────────
  function renderSettings() {
    const s = A.state.store.get().settings;
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    const chk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = !!val; };
    set('set-theme', s.theme);
    set('set-startup', s.startup);
    set('set-homepage', s.homepage);
    chk('set-shortcuts', s.showShortcuts);
    chk('set-bookmarks-bar', s.showBookmarksBar);
    set('set-ntp-bg', s.ntpBackground || '#000000');
    set('set-engine', s.engine);
    chk('set-suggestions', s.suggestions);
    set('set-zoom', String(s.zoom));
    set('set-downloads', s.downloadsDir);
    set('set-perf', s.perfMode);
    chk('set-restore-session', s.restoreSession);
    chk('set-adblock', s.adblock);
    chk('set-https-only', s.httpsOnly);
    chk('set-dark-sites', s.darkSites);
    chk('set-keep-tabs', s.keepTabs);
    set('set-keep-cap', String(s.keepAliveCap));
    set('set-translation-provider', s.translationProvider);
    set('set-translation-language', s.translationLanguage);
    renderPerfStatus();
    renderAdblockStatus();
    document.querySelectorAll('#set-accent-row .swatch').forEach(b =>
      b.classList.toggle('active', b.dataset.accent === s.accent));
  }

  // Tells the user whether performance mode is actually running.
  function renderPerfStatus() {
    const el = document.getElementById('set-perf-status');
    if (!el || !A.state.perfModeInfo) return;
    const info = A.state.perfModeInfo();
    el.classList.remove('on', 'off');
    if (info.active) {
      el.classList.add('on');
      el.textContent = 'Active - animations, blur and shadows are off. The low-memory Chromium profile is selected for the next restart (no GPU process, 8 MB cache, small JS heap).';
    } else {
      el.classList.add('off');
      el.textContent = 'Not active on this machine (detected ' + info.cores +
        ' CPU cores, ' + info.mem + ' GB RAM). Choose "On" to force it.';
    }
  }

  function setPerfNote(text, cls) {
    const el = document.getElementById('set-perf-status');
    if (!el) return;
    let hint = document.getElementById('perf-restart-hint');
    if (!hint) {
      hint = document.createElement('div');
      hint.id = 'perf-restart-hint';
      el.parentNode.appendChild(hint);
    }
    hint.textContent = text || '';
    hint.className = cls || '';
  }

  let toastTimer = null;
  function toast(text, kind) {
    let el = document.getElementById('app-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'app-toast';
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = String(text || '');
    el.className = kind || '';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'hidden'; }, 2600);
  }

  function updateFindCount(result) {
    const el = A.dom.findCount;
    if (!el) return;
    const data = result || {};
    const ordinal = Number(data.activeMatchOrdinal) || 0;
    const matches = Number(data.matches) || 0;
    el.textContent = ordinal + '/' + matches;
  }

  function renderAdblockStatus() {
    const el = document.getElementById('adblock-status');
    if (!el) return;
    const stats = A.state.store.get().adblockStats;
    const settings = A.state.store.get().settings;
    el.classList.toggle('on', !!settings.adblock);
    el.textContent = settings.adblock
      ? 'On · ' + stats.rules + ' rules · ' + stats.blocked + ' requests blocked · source: ' + stats.source
      : 'Off · tracking and advertising requests are not filtered';
  }

  function setBookmarkSearch(value) {
    bmSearch = String(value || '').slice(0, 200);
    renderBookmarks();
  }

  function closeBookmarkModal() {
    const modal = document.getElementById('bookmark-modal');
    if (modal) modal.classList.add('hidden');
  }

  function openBookmarkEditor(url) {
    const b = (A.state.store.get().bookmarks || []).find(x => x.url === url);
    if (!b) { toast('Bookmark not found', 'error'); return; }
    const modal = document.getElementById('bookmark-modal');
    document.getElementById('bm-modal-title').textContent = 'Edit bookmark';
    document.getElementById('bm-edit-title').value = b.title || '';
    document.getElementById('bm-edit-url').value = b.url || '';
    document.getElementById('bm-edit-folder').value = (b.folderPath || ['Bookmarks bar']).join(' / ');
    modal.dataset.url = b.url;
    modal.classList.remove('hidden');
    document.getElementById('bm-edit-title').focus();
  }

  function saveBookmarkEditor() {
    const modal = document.getElementById('bookmark-modal');
    const originalUrl = modal.dataset.url || '';
    const title = document.getElementById('bm-edit-title').value.trim().slice(0, 200);
    const url = document.getElementById('bm-edit-url').value.trim().slice(0, 2000);
    const folderRaw = document.getElementById('bm-edit-folder').value.trim();
    const folderPath = folderRaw ? folderRaw.split('/').map(s => s.trim()).filter(Boolean) : ['Bookmarks bar'];
    if (!C.isValidHttpUrl(url)) { toast('Enter a valid HTTP(S) URL', 'error'); return; }
    const result = A.state.updateBookmark(originalUrl, { title: title || url, url, folderPath });
    if (result && result.error) { toast(result.error, 'error'); return; }
    closeBookmarkModal();
    renderBookmarks(); renderBookmarksBar(); renderNtpShortcuts();
    toast('Bookmark updated');
  }

  function confirmDeleteBookmark(url, title) {
    const name = (title || url || 'this bookmark').slice(0, 80);
    if (!window.confirm(`Delete bookmark "${name}"?\n\nThis action cannot be undone.`)) return;
    A.state.removeBookmark(url);
    renderBookmarks(); renderBookmarksBar(); renderNtpShortcuts();
    toast('Bookmark deleted');
  }

  function renameBookmarkFolder(folder) {
    const parts = String(folder || '').split(' / ').map(s => s.trim()).filter(Boolean);
    const current = parts[parts.length - 1] || folder;
    const next = window.prompt('Rename folder', current);
    if (next == null) return;
    const result = A.state.renameBookmarkFolder(parts, next);
    if (result && result.error) { toast(result.error, 'error'); return; }
    renderBookmarks(); renderBookmarksBar();
    toast('Folder renamed');
  }

  function deleteBookmarkFolder(folder) {
    const parts = String(folder || '').split(' / ').map(s => s.trim()).filter(Boolean);
    if (!parts.length || (parts.length === 1 && parts[0] === 'Bookmarks bar')) { toast('Default folder cannot be deleted', 'error'); return; }
    const moveToParent = window.confirm(`Delete folder "${folder}"?\n\nPress OK to move its bookmarks to the parent folder. Press Cancel to keep the folder.`);
    if (!moveToParent) return;
    const deleteAll = window.confirm(`Delete bookmarks inside "${folder}" too?\n\nPress OK to delete bookmarks inside this folder. Press Cancel to move them to the parent folder.`);
    const result = A.state.deleteBookmarkFolder(parts, deleteAll ? 'delete-bookmarks' : 'move-to-parent');
    if (result && result.error) { toast(result.error, 'error'); return; }
    renderBookmarks(); renderBookmarksBar(); renderNtpShortcuts();
    toast(deleteAll ? 'Folder and bookmarks deleted' : 'Folder deleted; bookmarks moved');
  }

  function initBookmarkManager() {
    const search = document.getElementById('bm-search');
    if (search) search.addEventListener('input', e => setBookmarkSearch(e.target.value));
    const addFolder = document.getElementById('bm-add-folder');
    if (addFolder) addFolder.addEventListener('click', () => {
      const name = window.prompt('New folder name');
      if (name == null) return;
      const clean = String(name).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100);
      if (!clean) { toast('Folder name is required', 'error'); return; }
      A.state.createBookmarkFolder(['Bookmarks bar', clean]);
      renderBookmarks();
      toast('Folder created');
    });
    const modal = document.getElementById('bookmark-modal');
    if (modal) {
      modal.addEventListener('click', e => { if (e.target === modal) closeBookmarkModal(); });
      document.getElementById('bm-edit-cancel').addEventListener('click', closeBookmarkModal);
      document.getElementById('bm-edit-save').addEventListener('click', saveBookmarkEditor);
      modal.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); closeBookmarkModal(); }
        if (e.key === 'Enter' && e.target && e.target.tagName !== 'BUTTON') { e.preventDefault(); saveBookmarkEditor(); }
      });
    }
  }

  A.ui = {
    renderPerfStatus, setPerfNote, renderAdblockStatus, toast, updateFindCount, showTabMenu,
    renderTabsBar, updateTabTitleView, renderNtpShortcuts, renderRecent, renderBookmarksBar,
    renderHistory, renderDownloads, renderBookmarks, renderExtensions, renderSettings,
    setBookmarkSearch, openBookmarkEditor, confirmDeleteBookmark, renameBookmarkFolder, deleteBookmarkFolder,
    initBookmarkManager, closeBookmarkModal,
  };
})(window.Astarix);