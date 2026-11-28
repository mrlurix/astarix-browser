// ─────────────────────────────────────────────────────────────
// Bookmark import/export. DOMParser creates an inert document; only
// validated HTTP(S) anchors are copied into the application store.
// ─────────────────────────────────────────────────────────────

window.Astarix = window.Astarix || {};

(function (A) {
  function parseHtml(text) {
    if (typeof text !== 'string' || text.length > 5 * 1024 * 1024) return [];
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const out = [];
    const seen = new Set();
    const walk = (container, folders) => {
      if (!container || out.length >= A.config.LIMITS.MAX_BOOKMARKS) return;
      for (const node of Array.from(container.children)) {
        if (out.length >= A.config.LIMITS.MAX_BOOKMARKS) return;
        if (node.tagName === 'DT') {
          const folderNode = Array.from(node.children).find(child => child.tagName === 'H3');
          if (folderNode) {
            const name = (folderNode.textContent || '').trim().slice(0, 100);
            const list = Array.from(node.children).find(child => child.tagName === 'DL');
            if (name && folders.length < 8) walk(list, folders.concat(name));
            continue;
          }
          const anchor = Array.from(node.children).find(child => child.tagName === 'A');
          if (!anchor) continue;
          const href = anchor.getAttribute('href') || '';
          if (!A.config.isValidHttpUrl(href)) continue;
          let url;
          try { url = new URL(href).toString(); } catch (_) { continue; }
          if (seen.has(url)) continue;
          seen.add(url);
          const title = (anchor.textContent || url).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200) || url;
          const added = Number(anchor.getAttribute('add_date'));
          out.push({ url, title, folderPath: folders.slice(), time: Number.isFinite(added) && added > 0 ? added * 1000 : Date.now() });
        } else if (node.tagName === 'DL') {
          walk(node, folders);
        }
      }
    };
    walk(doc.body || doc.documentElement, ['Bookmarks bar']);
    return out;
  }

  async function importFile() {
    const api = window.electronAPI;
    if (!api?.readBookmarkFile) return { error: 'Bookmark import is unavailable' };
    try {
      const result = await api.readBookmarkFile();
      if (!result || result.canceled) return { canceled: true };
      if (result.error) return result;
      const parsed = parseHtml(result.text || '');
      if (!parsed.length) return { error: 'No valid HTTP(S) bookmarks were found' };
      const added = A.state.mergeBookmarks(parsed);
      A.ui.renderBookmarks();
      A.ui.renderBookmarksBar();
      A.ui.renderNtpShortcuts();
      return { ok: true, added, found: parsed.length };
    } catch (err) {
      return { error: err.message || 'Bookmark import failed' };
    }
  }

  async function exportFile() {
    const api = window.electronAPI;
    if (!api?.writeBookmarkFile) return { error: 'Bookmark export is unavailable' };
    const list = A.state.store.get().bookmarks;
    if (!list.length) return { error: 'There are no bookmarks to export' };
    try {
      const output = window.AstarixBookmarkFormat.serializeBookmarks(list);
      const result = await api.writeBookmarkFile(output.html);
      if (!result || result.canceled) return { canceled: true };
      return result && result.error ? result : { ok: true, count: output.count };
    } catch (err) {
      return { error: err.message || 'Bookmark export failed' };
    }
  }

  A.bookmarkIO = { parseHtml, importFile, exportFile };
})(window.Astarix);
