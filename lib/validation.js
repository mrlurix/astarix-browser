// ─────────────────────────────────────────────────────────────
// Shared main-process validation. Every IPC payload is treated as
// hostile and reduced to a small, explicit schema before use.
// ─────────────────────────────────────────────────────────────

const MAX_URL = 2000;
const MAX_TABS = 30;
const SESSION_STORAGES = new Set([
  'cookies',
  'filesystem',
  'indexdb',
  'localstorage',
  'shadercache',
  'serviceworkers',
  'cachestorage',
  'websql',
]);
const HISTORY_RANGES = new Set(['hour', 'day', 'week', 'month', 'all']);
const DOWNLOAD_ACTIONS = new Set(['pause', 'resume', 'cancel', 'reveal', 'open']);

function isHttpUrl(value, maxLength = MAX_URL) {
  if (typeof value !== 'string' || !value || value.length > maxLength) return false;
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  try {
    const u = new URL(value);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch (_) {
    return false;
  }
}

// Canonical form used by the HTTPS-only authority. A mixed-case scheme such
// as HTTP:// is valid input but must not escape an https upgrade.
function canonicalHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URL) return '';
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!u.hostname) return '';
    return u.toString();
  } catch (_) {
    return '';
  }
}

function httpsUrlOf(canonical) {
  const u = new URL(canonical);
  u.protocol = 'https:';
  return u.toString();
}

function publicHttpUrl(value) {
  if (!isHttpUrl(value)) return '';
  try {
    const u = new URL(value);
    // Credentials in an address are easy to leak through clipboard history.
    if (u.username || u.password) return '';
    return u.toString();
  } catch (_) {
    return '';
  }
}

function hostnameOf(value) {
  if (!isHttpUrl(value)) return '';
  try {
    return new URL(value).hostname.toLowerCase().replace(/\.$/, '').slice(0, 253);
  } catch (_) {
    return '';
  }
}

function sanitizeSession(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.version !== 1 || !Array.isArray(raw.tabs) || raw.tabs.length > MAX_TABS) return null;
  const ids = new Set();
  const tabs = [];
  let counter = 0;
  for (const item of raw.tabs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (!Number.isSafeInteger(item.id) || item.id < 1 || item.id > 1000000 || ids.has(item.id)) return null;
    ids.add(item.id);
    counter = Math.max(counter, item.id);
    if (typeof item.url !== 'string' || item.url.length > MAX_URL) return null;
    if (item.url && !isHttpUrl(item.url)) return null;
    if (typeof item.title !== 'string' || item.title.length > 200) return null;
    tabs.push({
      id: item.id,
      url: item.url,
      title: item.title.slice(0, 200),
      pinned: item.pinned === true,
    });
  }
  if (!tabs.length) return { version: 1, activeTabId: null, tabCounter: 0, tabs: [] };
  const activeTabId = ids.has(raw.activeTabId) ? raw.activeTabId : tabs[0].id;
  return { version: 1, activeTabId, tabCounter: counter, tabs };
}

function validateClearDataPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: 'Invalid browsing-data request' };
  }
  if ((!Array.isArray(payload.storages) || !payload.storages.length) && payload.cache !== true && payload.history !== true) {
    return { error: 'No data categories selected' };
  }
  const inputStorages = Array.isArray(payload.storages) ? payload.storages : [];
  if (inputStorages.length > SESSION_STORAGES.size) {
    return { error: 'Too many storage types selected' };
  }
  const storages = [];
  for (const name of inputStorages) {
    if (typeof name !== 'string' || !SESSION_STORAGES.has(name)) return { error: 'Unknown storage type' };
    if (!storages.includes(name)) storages.push(name);
  }
  const historyRange = payload.historyRange == null ? 'all' : payload.historyRange;
  if (typeof historyRange !== 'string' || !HISTORY_RANGES.has(historyRange)) {
    return { error: 'Invalid history time range' };
  }
  return { storages, historyRange, clearHistory: payload.history === true, clearCache: payload.cache === true };
}

function validateAdblockConfig(enabled, trustedSites) {
  if (typeof enabled !== 'boolean') return { error: 'Invalid protection state' };
  if (!Array.isArray(trustedSites) || trustedSites.length > 100) return { error: 'Invalid trusted-site list' };
  const hosts = [];
  for (const value of trustedSites) {
    if (typeof value !== 'string' || value.length > 253) return { error: 'Invalid trusted site' };
    const host = value.trim().toLowerCase().replace(/\.$/, '');
    if (!/^[a-z0-9.-]+$/.test(host) || host.includes('..') || host.startsWith('.') || host.startsWith('-')) {
      return { error: 'Invalid trusted site' };
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  return { enabled, trustedSites: hosts };
}

function validateDownloadAction(action, id) {
  if (typeof action !== 'string' || !DOWNLOAD_ACTIONS.has(action)) return { error: 'Unknown download action' };
  if (typeof id !== 'string' || !/^dl-[a-z0-9-]{5,90}$/i.test(id)) return { error: 'Invalid download identifier' };
  return { action, id };
}

function isSafeFavicon(value) {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value)) return false;
  if (/^data:image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|jpg|gif|webp|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(value)) {
    return value.length <= 32 * 1024;
  }
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
  } catch (_) {
    return false;
  }
}

function sanitizeFavicon(value) {
  return isSafeFavicon(value) ? String(value).trim() : '';
}

function validWebContentsId(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}

function validateReleaseUrl(value) {
  if (typeof value !== 'string' || value.length > 300) return '';
  const prefix = 'https://github.com/mrlurix/astarix-browser/releases/tag/';
  if (!value.startsWith(prefix)) return '';
  const tag = value.slice(prefix.length);
  if (!/^v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(tag)) return '';
  return value;
}

module.exports = {
  MAX_URL,
  MAX_TABS,
  SESSION_STORAGES,
  HISTORY_RANGES,
  DOWNLOAD_ACTIONS,
  isHttpUrl,
  canonicalHttpUrl,
  httpsUrlOf,
  publicHttpUrl,
  hostnameOf,
  isSafeFavicon,
  sanitizeFavicon,
  sanitizeSession,
  validateClearDataPayload,
  validateAdblockConfig,
  validateDownloadAction,
  validWebContentsId,
  validateReleaseUrl,
};
