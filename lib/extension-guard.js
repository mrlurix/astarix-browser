// ─────────────────────────────────────────────────────────────
// Extension security screening — shared by every install path
// (local folder AND Chrome Web Store). One implementation so the
// two entry points can never drift apart.
//
// Threat model: an extension runs with elevated web privileges in
// the page context. We therefore refuse anything that is broadly
// powerful, and we report what was requested so the user can see
// exactly why an install was refused.
// ─────────────────────────────────────────────────────────────

// ── Tier 1: never allowed ─────────────────────────────────────
// These let an extension escape its own sandbox or reach outside the
// browser (native code, the debugger, global traffic interception,
// reading every cookie, rewriting other extensions). We refuse them
// outright, no prompt.
const BLOCKED_PERMISSIONS = new Set([
  'nativemessaging',
  'debugger',
  'management',
  'proxy',
  'webrequestblocking',
  'webrequestauthprovider',
  'declarativenetrequest',
  'declarativenetrequestwithhostaccess',
  'browsingdata',
  'downloads',
  'privacy',
  'desktopcapture',
  'tabcapture',
  'pagecapture',
  'systemdisplay',
  'webnfc',
  'identity',
]);

// ── Tier 2: powerful but legitimate ──────────────────────────
// Common in real extensions (ad blockers, translators). They are
// allowed, but the user is told exactly what the extension wants.
const NOTABLE_PERMISSIONS = new Set([
  'cookies',
  'webrequest',
  'tabs',
  'history',
  'bookmarks',
  'bookmarksprivate',
  'topsites',
  'omnibox',
  'search',
  'sessionrestore',
  'sessions',
  'contentSettings',
  'clipboardread',
  'idle',
  'backgroundsync',
  'notifications',
  'contextMenus',
  'scripting',
  'activeTab',
  'webNavigation',
  // Device and location access must never install silently. Electron does not
  // show its own native permission prompt for preloaded extensions, so this
  // screen is the only consent boundary the user ever sees.
  'geolocation',
  'serial',
  'usb',
  'bluetooth',
  'hid',
  'socket',
  'systemInformation',
  'audioCapture',
  'videoCapture',
  'webAuthenticationProxy',
]);
const NOTABLE_KEYS = new Set(Array.from(NOTABLE_PERMISSIONS, p => p.toLowerCase()));

// A small allow-list of permissions that are harmless on their own. Anything
// not explicitly known is treated as notable: an unknown future permission
// must not bypass the consent dialog just because this list was not updated.
const SAFE_PERMISSIONS = new Set(['storage', 'alarms', 'i18n', 'offline', 'unlimitedStorage', 'fontSettings']);
const SAFE_KEYS = new Set(Array.from(SAFE_PERMISSIONS, p => p.toLowerCase()));
function isNotablePermission(value) {
  const key = String(value || '').toLowerCase();
  return NOTABLE_KEYS.has(key) || !SAFE_KEYS.has(key);
}

// Multi-label public suffixes where a leading wildcard still covers a very
// large, attacker-relevant share of the web. Kept as an explicit conservative
// list so that `*.example.com` remains a scoped pattern.
const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'sch.uk', 'ltd.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'net.nz', 'org.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'co.kr', 'or.kr', 'ne.kr',
  'com.br', 'com.cn', 'com.tw', 'com.hk', 'com.sg', 'com.mx', 'com.ar', 'com.tr',
  'com.pl', 'com.ua', 'co.in', 'net.in', 'org.in', 'co.il', 'co.za', 'com.ng',
  'co.id', 'or.id', 'web.app', 'github.io', 'pages.dev',
  'com.uy', 'co.th', 'com.vn', 'com.ph', 'co.kr', 'com.pe', 'com.ec',
]);

// Second-level labels used by shared hosting / public suffix operators. A
// wildcard under any of these covers a huge, cross-tenant origin set.
const SHARED_HOST_LABELS = new Set([
  'co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob', 'gouv',
  'app', 'apps', 'pages', 'workers', 'appspot', 'vercel', 'herokuapp',
  'azurewebsites', 'cloudfront', 'github', 'gitlab', 'netlify', 'surge',
  'firebaseapp', 'webapp', 'onrender', 'railway', 'fly', 's3', 'website',
]);

// Host patterns that reach every origin or an entire public suffix.
function isBroadHost(pattern) {
  const p = String(pattern || '').trim().toLowerCase();
  if (!p) return false;
  if (p === '<all_urls>' || p === '*') return true;

  const m = p.match(/^([a-z*][a-z0-9+.*-]*):\/\/(.*)$/);
  if (!m) return false;
  const rest = m[2];
  if (!rest) return false;
  if (/^[/*]+$/.test(rest)) return true;

  const host = rest.split('/')[0].split('?')[0].replace(/:\d+$/, '');
  if (host === '*') return true;
  // Only a leading `*.` wildcard is a valid Chrome host pattern. It is broad
  // when it covers a whole TLD/public suffix (e.g. *.com, *.co.uk) but scoped
  // for a registrable domain such as *.example.com.
  if (/^\*\.[^*]+$/.test(host)) {
    const base = host.slice(2);
    const labels = base.split('.').filter(Boolean);
    if (labels.length === 1) return base !== 'localhost';
    if (labels.length === 2 && SHARED_HOST_LABELS.has(labels[0])) return true;
    return MULTI_LABEL_SUFFIXES.has(base);
  }
  return false;
}

function looksLikeHostPattern(value) {
  return typeof value === 'string' && (value.trim() === '<all_urls>' || value.includes('://') || value.trim() === '*');
}

function normList(v) {
  return (Array.isArray(v) ? v : []).filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(Boolean);
}

// Returns one of:
//   { ok: true, ... }
//   { ok: false, reason: 'dangerous-permission' | 'broad-content-script', error }
//   { ok: true, needsConsent: true, consent: {...} }   (broad host access)
function screenManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, error: 'Invalid manifest', reason: 'invalid' };
  }

  const declaredPerms = [
    ...(Array.isArray(manifest.permissions) ? manifest.permissions : []),
    ...(Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : []),
  ].filter(p => typeof p === 'string').map(p => p.trim()).filter(Boolean);
  // Manifest V2 may place host patterns in permissions instead of
  // host_permissions. They must pass through the same consent boundary.
  const perms = declaredPerms.filter(p => !looksLikeHostPattern(p));
  const hostPerms = [
    ...declaredPerms.filter(looksLikeHostPattern),
    ...normList(manifest.host_permissions),
    ...normList(manifest.optional_host_permissions),
  ];

  const blockedEntry = perms.find(p => BLOCKED_PERMISSIONS.has(p.toLowerCase()));
  if (blockedEntry) {
    const blockedPerm = Array.from(BLOCKED_PERMISSIONS).find(p => p === blockedEntry.toLowerCase());
    return {
      ok: false,
      error: `This extension asks for the "${blockedPerm}" permission, which Astarix never grants because it can reach outside the browser.`,
      reason: 'dangerous-permission',
    };
  }

  // Content scripts injected everywhere are the one case we still refuse,
  // because they run on pages you cannot inspect.
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  for (const cs of scripts) {
    const matches = normList(cs && cs.matches);
    if (matches.some(isBroadHost)) {
      return {
        ok: false,
        error: 'This extension injects its code into every website, which Astarix does not allow.',
        reason: 'broad-content-script',
      };
    }
  }

  const broadHosts = hostPerms.filter(isBroadHost);
  const specificHosts = hostPerms.filter(h => !isBroadHost(h));
  const notable = perms.filter(isNotablePermission);
  const mv3 = manifest.manifest_version === 3;

  if (broadHosts.length) {
    return {
      ok: true,
      manifest,
      needsConsent: true,
      consent: {
        name: typeof manifest.name === 'string' ? manifest.name.slice(0, 100) : 'This extension',
        hosts: broadHosts.slice(0, 10),
        notable: notable.slice(0, 10),
        mv3,
      },
      allowedPermissions: perms.filter(p => !BLOCKED_PERMISSIONS.has(p.toLowerCase())),
      allowedHosts: specificHosts,
    };
  }

  return {
    ok: true,
    manifest,
    needsConsent: notable.length > 0,
    consent: notable.length ? { name: typeof manifest.name === 'string' ? manifest.name.slice(0, 100) : 'This extension', notable: notable.slice(0, 10), mv3 } : null,
    allowedPermissions: perms.filter(p => !BLOCKED_PERMISSIONS.has(p.toLowerCase())),
    allowedHosts: specificHosts,
  };
}

module.exports = { screenManifest, isBroadHost, BLOCKED_PERMISSIONS, NOTABLE_PERMISSIONS };