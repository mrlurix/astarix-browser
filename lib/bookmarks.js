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

function normalizeFavicon(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value)) return '';
  if (/^data:image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|jpg|gif|webp|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(value)) {
    return value.length <= 32 * 1024 ? value.trim() : '';
  }
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname ? value.trim() : '';
  } catch (_) {
    return '';
  }
}

function normalizeFolderPath(value) {
  if (value == null) return ['Bookmarks bar'];
  const list = Array.isArray(value) ? value : [value];
  const out = [];
  for (const part of list) {
    if (typeof part !== 'string') continue;
    const clean = part.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100);
    if (!clean) continue;
    out.push(clean);
    if (out.length >= MAX_FOLDER_DEPTH) break;
  }
  return out.length ? out : ['Bookmarks bar'];
}

function sameFolderPath(a, b) {
  const aa = normalizeFolderPath(a);
  const bb = normalizeFolderPath(b);
  return aa.length === bb.length && aa.every((part, i) => part === bb[i]);
}

function pathStartsWith(path, prefix) {
  const p = normalizeFolderPath(path);
  const pre = normalizeFolderPath(prefix);
  return pre.length <= p.length && pre.every((part, i) => p[i] === part);
}

function normalizeBookmark(item) {
  if (!item || typeof item !== 'object' || !isSafeUrl(item.url)) return null;
  const url = new URL(item.url).toString();
  const title = (typeof item.title === 'string' && item.title.trim() ? item.title : url)
    .replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200);
  const out = {
    url,
    title,
    time: Number.isFinite(item.time) ? item.time : 0,
    folderPath: normalizeFolderPath(item.folderPath),
  };
  const favicon = normalizeFavicon(item.favicon);
  if (favicon) out.favicon = favicon;
  return out;
}

function normalizeBookmarks(raw, cap = MAX_BOOKMARKS) {
  if (!Array.isArray(raw) || cap <= 0) return [];
  const out = [];
  const urls = new Set();
  for (const item of raw) {
    const normalized = normalizeBookmark(item);
    if (!normalized || urls.has(normalized.url)) continue;
    urls.add(normalized.url);
    out.push(normalized);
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

function listFolders(bookmarks) {
  const set = new Set(['Bookmarks bar']);
  for (const b of normalizeBookmarks(bookmarks)) {
    const path = normalizeFolderPath(b.folderPath);
    for (let i = 1; i <= path.length; i++) set.add(path.slice(0, i).join(' / '));
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function updateBookmark(bookmarks, originalUrl, patch) {
  const list = normalizeBookmarks(bookmarks);
  const target = isSafeUrl(originalUrl) ? new URL(originalUrl).toString() : String(originalUrl || '');
  const idx = list.findIndex(b => b.url === target);
  if (idx < 0) return { error: 'Bookmark not found', bookmarks: list };
  const next = Object.assign({}, list[idx], patch || {});
  const normalized = normalizeBookmark(next);
  if (!normalized) return { error: 'Invalid bookmark', bookmarks: list };
  const duplicate = list.find((b, i) => i !== idx && b.url === normalized.url);
  if (duplicate) return { error: 'A bookmark with this URL already exists', bookmarks: list };
  list[idx] = normalized;
  return { ok: true, bookmark: normalized, bookmarks: normalizeBookmarks(list) };
}

function removeBookmark(bookmarks, url) {
  const target = isSafeUrl(url) ? new URL(url).toString() : String(url || '');
  return normalizeBookmarks(bookmarks).filter(b => b.url !== target);
}

function moveBookmark(bookmarks, url, folderPath) {
  const target = isSafeUrl(url) ? new URL(url).toString() : String(url || '');
  const list = normalizeBookmarks(bookmarks);
  const idx = list.findIndex(b => b.url === target);
  if (idx < 0) return { error: 'Bookmark not found', bookmarks: list };
  const item = Object.assign({}, list[idx], { folderPath: normalizeFolderPath(folderPath) });
  list.splice(idx, 1);
  let insertAt = list.length;
  for (let i = list.length - 1; i >= 0; i--) {
    if (sameFolderPath(list[i].folderPath, item.folderPath)) { insertAt = i + 1; break; }
  }
  list.splice(insertAt, 0, item);
  return { ok: true, bookmarks: normalizeBookmarks(list) };
}

function reorderBookmarks(bookmarks, sourceUrl, targetUrl, position = 'before') {
  const src = isSafeUrl(sourceUrl) ? new URL(sourceUrl).toString() : String(sourceUrl || '');
  const dst = isSafeUrl(targetUrl) ? new URL(targetUrl).toString() : String(targetUrl || '');
  const list = normalizeBookmarks(bookmarks);
  const from = list.findIndex(b => b.url === src);
  const to = list.findIndex(b => b.url === dst);
  if (from < 0 || to < 0 || from === to) return { error: 'Bookmark not found', bookmarks: list };
  const [item] = list.splice(from, 1);
  const target = list.find(b => b.url === dst);
  if (target) item.folderPath = normalizeFolderPath(target.folderPath);
  let insertAt = list.findIndex(b => b.url === dst);
  if (insertAt < 0) insertAt = list.length;
  if (position === 'after') insertAt += 1;
  list.splice(insertAt, 0, item);
  return { ok: true, bookmarks: normalizeBookmarks(list) };
}

function renameFolder(bookmarks, fromPath, toName) {
  const from = normalizeFolderPath(fromPath);
  const cleanName = String(toName || '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100);
  if (!cleanName) return { error: 'Folder name is required', bookmarks: normalizeBookmarks(bookmarks) };
  const base = from.slice(0, -1);
  const to = base.concat(cleanName);
  const list = normalizeBookmarks(bookmarks).map(b => {
    if (!pathStartsWith(b.folderPath, from)) return b;
    const rest = normalizeFolderPath(b.folderPath).slice(from.length);
    return Object.assign({}, b, { folderPath: to.concat(rest) });
  });
  return { ok: true, bookmarks: normalizeBookmarks(list) };
}

function deleteFolder(bookmarks, folderPath, mode = 'move-to-parent') {
  const target = normalizeFolderPath(folderPath);
  if (target.length === 1 && target[0] === 'Bookmarks bar') return { error: 'Default folder cannot be deleted', bookmarks: normalizeBookmarks(bookmarks) };
  const parent = target.slice(0, -1);
  const list = [];
  for (const b of normalizeBookmarks(bookmarks)) {
    if (!pathStartsWith(b.folderPath, target)) { list.push(b); continue; }
    if (mode === 'delete-bookmarks') continue;
    const rest = normalizeFolderPath(b.folderPath).slice(target.length);
    list.push(Object.assign({}, b, { folderPath: normalizeFolderPath(parent.concat(rest)) }));
  }
  return { ok: true, bookmarks: normalizeBookmarks(list) };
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
  normalizeFavicon,
  normalizeFolderPath,
  sameFolderPath,
  pathStartsWith,
  normalizeBookmark,
  normalizeBookmarks,
  mergeBookmarks,
  listFolders,
  updateBookmark,
  removeBookmark,
  moveBookmark,
  reorderBookmarks,
  renameFolder,
  deleteFolder,
  escapeHtml,
  serializeBookmarks,
  validateBookmarkFile,
};
});
