// ─────────────────────────────────────────────────────────────
// Chromium/Netscape bookmark format helpers. Folder hierarchy is
// represented as folderPath: ['Parent', 'Child'] on each bookmark.
// HTML is inert data here; nothing is ever executed.
// ─────────────────────────────────────────────────────────────

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AstarixBookmarkFormat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const MAX_BOOKMARKS = 500;
const MAX_FOLDER_DEPTH = 8;

function isSafeUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2000 || /[\x00-\x1f\x7f]/.test(value)) return false;
  try {
    const u = new URL(value);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch (_) {
    return false;
  }
}

function normalizeFolderPath(value) {
  if (value == null) return ['Bookmarks bar'];
  const list = Array.isArray(value) ? value : [value];
  const out = [];
  for (const part of list) {
    if (typeof part !== 'string') return ['Bookmarks bar'];
    const clean = part.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100);
    if (!clean) continue;
    out.push(clean);
    if (out.length >= MAX_FOLDER_DEPTH) break;
  }
  return out.length ? out : ['Bookmarks bar'];
}

function normalizeBookmarks(raw, cap = MAX_BOOKMARKS) {
  if (!Array.isArray(raw) || cap <= 0) return [];
  const out = [];
  const urls = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || !isSafeUrl(item.url)) continue;
    const url = new URL(item.url).toString();
    if (urls.has(url)) continue;
    urls.add(url);
    const title = (typeof item.title === 'string' && item.title.trim() ? item.title : url)
      .replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200);
    out.push({
      url,
      title,
      time: Number.isFinite(item.time) ? item.time : 0,
      folderPath: normalizeFolderPath(item.folderPath),
    });
    if (out.length >= cap) break;
  }
  return out;
}

function mergeBookmarks(existing, incoming, cap = MAX_BOOKMARKS) {
  const base = normalizeBookmarks(existing, cap);
  const seen = new Set(base.map(b => b.url));
  const additions = [];
  for (const item of normalizeBookmarks(incoming, cap)) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    additions.push(item);
    if (base.length + additions.length >= cap) break;
  }
  return additions.concat(base);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeBookmarks(raw) {
  const bookmarks = normalizeBookmarks(raw);
  const root = { name: '', children: new Map() };
  for (const bookmark of bookmarks) {
    let node = root;
    for (const name of bookmark.folderPath) {
      if (!node.children.has(name)) node.children.set(name, { name, children: new Map() });
      node = node.children.get(name);
    }
    node.children.set('url:' + bookmark.url, { bookmark });
  }

  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Astarix Bookmarks</TITLE>',
    '<H1>Astarix Bookmarks</H1>',
    '<DL><p>',
  ];
  let count = 0;
  const emit = (node, depth) => {
    if (depth > MAX_FOLDER_DEPTH + 1) return;
    for (const child of node.children.values()) {
      if (child.bookmark) {
        const b = child.bookmark;
        lines.push('    <DT><A HREF="' + escapeHtml(b.url) + '" ADD_DATE="' + Math.floor(b.time / 1000 || 0) + '">' + escapeHtml(b.title) + '</A>');
        count++;
      } else {
        lines.push('    <DT><H3>' + escapeHtml(child.name) + '</H3>');
        lines.push('    <DL><p>');
        emit(child, depth + 1);
        lines.push('    </DL><p>');
      }
    }
  };
  emit(root, 0);
  lines.push('</DL><p>');
  return { html: lines.join('\n'), count };
}

function validateBookmarkFile(text) {
  if (typeof text !== 'string' || !text.length) return { error: 'The bookmark file is empty' };
  if (text.length > 5 * 1024 * 1024) return { error: 'The bookmark file is too large' };
  if (/<\s*(script|iframe|object|embed)\b/i.test(text)) return { error: 'The bookmark file contains active content' };
  if (!/<\s*a\b[^>]*href\s*=/i.test(text)) return { error: 'No bookmarks were found in that file' };
  return { ok: true };
}

return {
  MAX_BOOKMARKS,
  MAX_FOLDER_DEPTH,
  isSafeUrl,
  normalizeFolderPath,
  normalizeBookmarks,
  mergeBookmarks,
  escapeHtml,
  serializeBookmarks,
  validateBookmarkFile,
};
});
