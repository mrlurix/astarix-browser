// ─────────────────────────────────────────────────────────────
// Shared config, validation and safe-storage helpers.
// Single source of truth for engines, limits and persistence.
// ─────────────────────────────────────────────────────────────

function safeParseJSON(str, fallback) {
  if (str == null || str === '') return fallback;
  try { const v = JSON.parse(str); return v == null ? fallback : v; } catch (e) { return fallback; }
}

const SEARCH_ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=', icon: 'G' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=', icon: 'B' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=', icon: 'D' },
};
const ENGINE_KEYS = Object.keys(SEARCH_ENGINES);

// Own-property lookup: blocks prototype keys like "__proto__" / "constructor".
function hasEngine(key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(SEARCH_ENGINES, key);
}

// Muted, desktop-grade accents. Keys are unchanged so saved settings migrate.
const ACCENTS = {
  purple: { deep: '#5b21b6', brand: '#8b5cf6', vibrant: '#a78bfa', soft: '#c4b5fd' },
  blue: { deep: '#2f548f', brand: '#4f78c7', vibrant: '#6a90d6', soft: '#9db7e6' },
  green: { deep: '#2c7a56', brand: '#3f9f6e', vibrant: '#59b687', soft: '#8fcda9' },
  red: { deep: '#993b37', brand: '#c9605b', vibrant: '#d77a76', soft: '#e6a5a2' },
  orange: { deep: '#9a6127', brand: '#d08a3c', vibrant: '#dc9f5e', soft: '#e9c194' },
  pink: { deep: '#96446e', brand: '#c46a9b', vibrant: '#d187b2', soft: '#e3b3cf' },
  teal: { deep: '#267971', brand: '#2f8f87', vibrant: '#45a49b', soft: '#8cc5be' },
};
const ACCENT_KEYS = Object.keys(ACCENTS);

// ── Limits (memory + DoS protection on weak devices) ─────────
const LIMITS = {
  MAX_URL: 2000,
  MAX_TITLE: 200,
  MAX_TABS: 30,
  MAX_PINNED: 8,
  MAX_LIVE_TABS: 3,
  MAX_HISTORY: 200,
  MAX_DOWNLOADS: 50,
  MAX_BOOKMARKS: 500,
  MAX_EXTENSIONS: 20,
  MAX_STORED_ARRAY: 200,
  ZOOM_MIN: 0.3,
  ZOOM_MAX: 3.0,
};

const DEFAULT_SETTINGS = {
  theme: 'auto',
  accent: 'purple',
  startup: 'session',
  homepage: 'https://www.google.com',
  showShortcuts: true,
  showBookmarksBar: true,
  ntpBackground: '',
  engine: 'google',
  suggestions: true,
  zoom: 1.0,
  downloadsDir: '',
  perfMode: 'auto',
  restoreSession: true,
  adblock: true,
  trustedSites: [],
  httpsOnly: false,
  darkSites: false,
  darkSiteExceptions: [],
  keepTabs: false,
  keepAliveCap: 2,
  translationProvider: 'google-web',
  translationLanguage: 'en',
  aiPanelWidth: 380,
  aiPanelOpen: false,
  aiContextEnabled: false,
};

const DEFAULT_SHORTCUTS = [
  { label: 'Google', icon: 'G', url: 'https://www.google.com' },
  { label: 'YouTube', icon: 'Y', url: 'https://www.youtube.com' },
  { label: 'GitHub', icon: 'GH', url: 'https://www.github.com' },
  { label: 'Reddit', icon: 'R', url: 'https://www.reddit.com' },
];

// ── Validators ───────────────────────────────────────────────
function isValidHttpUrl(u) {
  if (typeof u !== 'string' || !u || u.length > LIMITS.MAX_URL || /[\x00-\x1f\x7f]/.test(u)) return false;
  try {
    const parsed = new URL(u);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !!parsed.hostname;
  } catch (_) {
    return false;
  }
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

function hostnameOf(u) {
  if (!isValidHttpUrl(u)) return '';
  try { return new URL(u).hostname.toLowerCase().replace(/\.$/, ''); } catch (_) { return ''; }
}

function upgradeToHttps(u) {
  if (typeof u !== 'string') return u;
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'http:') return u;
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch (_) {
    return u;
  }
}

// Sanitize a settings object coming from storage or a change event.
function sanitizeSettings(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const s = Object.assign({}, DEFAULT_SETTINGS);
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (Object.prototype.hasOwnProperty.call(src, k)) s[k] = src[k];
  }
  // Legacy single-key engine migration
  if (!src.engine) {
    const legacy = localStorage.getItem('astarix-engine');
    if (hasEngine(legacy)) s.engine = legacy;
  }
  if (!hasEngine(s.engine)) s.engine = 'google';
  if (s.theme !== 'dark' && s.theme !== 'light' && s.theme !== 'auto') s.theme = 'auto';
  if (s.startup !== 'session' && s.startup !== 'homepage' && s.startup !== 'newtab') s.startup = 'session';
  if (!ACCENT_KEYS.includes(s.accent)) s.accent = 'purple';
  if (!isValidHttpUrl(s.homepage)) s.homepage = DEFAULT_SETTINGS.homepage;
  if (typeof s.showShortcuts !== 'boolean') s.showShortcuts = true;
  if (typeof s.showBookmarksBar !== 'boolean') s.showBookmarksBar = true;
  if (typeof s.suggestions !== 'boolean') s.suggestions = true;
  if (typeof s.restoreSession !== 'boolean') s.restoreSession = true;
  if (typeof s.adblock !== 'boolean') s.adblock = true;
  if (typeof s.httpsOnly !== 'boolean') s.httpsOnly = false;
  if (typeof s.darkSites !== 'boolean') s.darkSites = false;
  if (typeof s.keepTabs !== 'boolean') s.keepTabs = false;
  if (!Number.isInteger(s.keepAliveCap)) s.keepAliveCap = 2;
  s.keepAliveCap = Math.min(LIMITS.MAX_LIVE_TABS, Math.max(1, s.keepAliveCap));
  s.trustedSites = Array.isArray(s.trustedSites)
    ? Array.from(new Set(s.trustedSites.filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(x => /^[a-z0-9.-]+$/.test(x) && x.length <= 253))).slice(0, 100)
    : [];
  s.darkSiteExceptions = Array.isArray(s.darkSiteExceptions)
    ? Array.from(new Set(s.darkSiteExceptions.filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(x => /^[a-z0-9.-]+$/.test(x) && x.length <= 253))).slice(0, 100)
    : [];
  if (s.translationProvider !== 'google-web' && s.translationProvider !== 'off') s.translationProvider = 'google-web';
  if (typeof s.translationLanguage !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(s.translationLanguage)) s.translationLanguage = 'en';
  if (typeof s.ntpBackground !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(s.ntpBackground)) s.ntpBackground = '';
  if (typeof s.zoom !== 'number' || !isFinite(s.zoom)) s.zoom = 1.0;
  s.zoom = Math.min(LIMITS.ZOOM_MAX, Math.max(LIMITS.ZOOM_MIN, s.zoom));
  if (typeof s.downloadsDir !== 'string' || s.downloadsDir.length > 260 || s.downloadsDir.includes('\0')) s.downloadsDir = '';
  if (s.perfMode !== 'auto' && s.perfMode !== 'on' && s.perfMode !== 'off') s.perfMode = 'auto';
  if (!Number.isInteger(s.aiPanelWidth)) s.aiPanelWidth = 380;
  s.aiPanelWidth = Math.min(720, Math.max(300, s.aiPanelWidth));
  if (typeof s.aiPanelOpen !== 'boolean') s.aiPanelOpen = false;
  if (typeof s.aiContextEnabled !== 'boolean') s.aiContextEnabled = false;
  return s;
}

// Read a capped, validated array from localStorage.
function readStoredArray(key, validate, cap) {
  const v = safeParseJSON(localStorage.getItem(key), []);
  if (!Array.isArray(v)) return [];
  return v.filter(validate).slice(0, cap);
}

function writeStored(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
}

function escapeHtml(s) {
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}

// URL detection: returns a navigable http(s) URL or null (→ search).
function normalizeInput(input) {
  if (typeof input !== 'string') return null;
  input = input.trim();
  if (!input || input.length > LIMITS.MAX_URL) return null;
  if (/[\x00-\x1f\x7f]/.test(input)) return null;
  if (/^https?:\/\//i.test(input)) {
    try { const u = new URL(input); return (u.protocol === 'http:' || u.protocol === 'https:') ? u.toString() : null; } catch (_) { return null; }
  }
  if (/^localhost(:\d+)?(\/.*)?$/i.test(input)) return 'http://' + input;
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/.*)?$/.test(input)) return 'http://' + input;
  if (/^(www\.)?[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(input)) return 'https://' + input;
  return null;
}

function buildUrl(input, engineKey) {
  const url = normalizeInput(input);
  if (url) return url;
  const eng = hasEngine(engineKey) ? SEARCH_ENGINES[engineKey] : SEARCH_ENGINES.google;
  return eng.url + encodeURIComponent(String(input || ''));
}

// -- Export -----------------------------------------------------

window.Astarix = window.Astarix || {};

window.Astarix.config = {
  safeParseJSON, escapeHtml,
  SEARCH_ENGINES, ENGINE_KEYS, ACCENTS, ACCENT_KEYS,
  LIMITS, DEFAULT_SETTINGS, DEFAULT_SHORTCUTS,
  isValidHttpUrl, isSafeFavicon, sanitizeFavicon, sanitizeSettings, readStoredArray, writeStored, hasEngine,
  normalizeInput, buildUrl, hostnameOf, upgradeToHttps,
};