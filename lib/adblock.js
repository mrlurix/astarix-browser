// ─────────────────────────────────────────────────────────────
// Lightweight domain-based ad/tracker blocker.
//
// The bundled fallback is intentionally small and auditable. An
// optional EasyList refresh downloads text only, accepts domain-anchor
// rules only, caps size/count/time, and caches the compiled host set.
// Cosmetic rules, regexes, scriptlets and arbitrary filter code are
// never evaluated. Top-level navigation is never blocked.
// ─────────────────────────────────────────────────────────────

const fs = require('fs');
const path = require('path');
const https = require('https');

const RULESET_VERSION = 1;
const UPDATE_URL = 'https://easylist.to/easylist/easylist.txt';
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
const MAX_RULES = 30000;
const MAX_CACHE_BYTES = 1024 * 1024;

// Common advertising, analytics and tracking endpoints. Sources are
// maintained public blocklists (EasyList, Disconnect and uBlock Origin
// default lists); this subset favors low false-positive risk.
const BUILTIN_RULES = Object.freeze([
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'adservice.google.com', 'ads.google.com', 'pagead2.googlesyndication.com',
  'amazon-adsystem.com', 'adnxs.com', 'adsrvr.org', 'adform.net',
  'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com',
  'revcontent.com', 'mgid.com', 'moatads.com', 'pubmatic.com',
  'rubiconproject.com', 'openx.net', 'casalemedia.com', '3lift.com',
  'smartadserver.com', 'yieldmo.com', 'sharethrough.com', 'teads.tv',
  'adjust.com', 'appsflyer.com', 'branch.io', 'kochava.com',
  'scorecardresearch.com', 'quantserve.com', 'comscore.com',
  'hotjar.com', 'hotjar.io', 'mouseflow.com', 'fullstory.com',
  'mixpanel.com', 'segment.io', 'segment.com', 'amplitude.com',
  'heap.io', 'heapanalytics.com', 'matomo.cloud', 'plausible.io',
  'statcounter.com', 'histats.com', 'chartbeat.com', 'chartbeat.net',
  'parsely.com', 'parselycdn.com', 'newrelic.com', 'nr-data.net',
  'sentry.io', 'bugsnag.com', 'logrocket.com', 'logrocket.io',
  'clarity.ms', 'decibelinsight.net', 'contentsquare.net',
  'facebook.net', 'facebook.com/tr', 'connect.facebook.net',
  'analytics.google.com', 'googletagmanager.com', 'google-analytics.com',
  'bat.bing.com', 'ads.twitter.com', 'analytics.twitter.com',
  'ads.yahoo.com', 'analytics.yahoo.com', 'yimg.com',
  'scorecardresearch.com', 'imrworldwide.com', 'nielsen.com',
  'demdex.net', 'omtrdc.net', 'everesttech.net', 'adsafeprotected.com',
  'serving-sys.com', 'flashtalking.com', 'mathtag.com',
  'bing-ads.microsoft.com', 'bat.bing.com', 'advertising.com',
  'rakuten advertising', 'linksynergy.com', 'awin.com', 'impactradius.com',
  'skimlinks.com', 'viglink.com', 'addthis.com', 'shareaholic.com',
  'zedo.com', 'exoclick.com', 'trafficjunky.com', 'juicyads.com',
  'adsterra.com', 'propellerads.com', 'popads.net', 'hilltopads.net',
  'onclickalgo.com', 'onclickmega.com', 'adcash.com', 'adf.ly',
]);

// Ignore a malformed historical placeholder rather than ever compiling it.
const fallback = BUILTIN_RULES.filter(x => /^[a-z0-9.-]+$/.test(x));
const FALLBACK_SET = new Set(fallback);

function normalizeHost(value) {
  if (typeof value !== 'string') return '';
  try { return new URL(value).hostname.toLowerCase().replace(/\.$/, ''); } catch (_) { return ''; }
}

function matchesHost(host, rule) {
  return host === rule || host.endsWith('.' + rule);
}

function isBlockedRequest(details, rules, trustedSites) {
  if (!details || typeof details.url !== 'string') return false;
  if (details.resourceType === 'main_frame' || details.resourceType === 'mainFrame') return false;
  const host = normalizeHost(details.url);
  if (!host) return false;

  const firstParty = normalizeHost(
    details.initiator || details.firstPartyUrl || details.originUrl || details.referrer || ''
  );
  if (firstParty && trustedSites.some(site => matchesHost(firstParty, site))) return false;

  for (const rule of rules) {
    if (matchesHost(host, rule)) return true;
  }
  return false;
}

function validateRules(raw) {
  if (!Array.isArray(raw)) return null;
  const set = new Set(FALLBACK_SET);
  let count = 0;
  for (const item of raw) {
    if (typeof item !== 'string') return null;
    const host = item.trim().toLowerCase().replace(/\.$/, '');
    if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) {
      return null;
    }
    if (!set.has(host)) { set.add(host); count++; }
    if (set.size > MAX_RULES) return null;
  }
  return { version: RULESET_VERSION, updatedAt: Date.now(), rules: Array.from(set) };
}

function loadRules(cacheFile) {
  try {
    const stat = fs.statSync(cacheFile);
    if (!stat.isFile() || stat.size > MAX_CACHE_BYTES) throw new Error('cache too large');
    const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (!raw || raw.version !== RULESET_VERSION || !Array.isArray(raw.rules)) throw new Error('bad cache');
    const compiled = validateRules(raw.rules);
    if (!compiled) throw new Error('bad rules');
    return { rules: new Set(compiled.rules), updatedAt: Number(raw.updatedAt) || 0, source: 'cache' };
  } catch (_) {
    return { rules: new Set(FALLBACK_SET), updatedAt: 0, source: 'builtin' };
  }
}

function parseEasyList(text) {
  if (typeof text !== 'string' || text.length > MAX_DOWNLOAD_BYTES) throw new Error('Filter list is too large');
  const rules = [];
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value.startsWith('!') || value.startsWith('[') || value.startsWith('@@')) continue;
    // Only a domain anchored at both ends. Anything with options, paths,
    // regex syntax or separators is ignored rather than interpreted.
    const m = value.match(/^\|\|([a-z0-9.-]+)\^$/i);
    if (!m) continue;
    const host = m[1].toLowerCase().replace(/\.$/, '');
    if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) continue;
    if (seen.has(host)) continue;
    seen.add(host);
    rules.push(host);
    if (rules.length > MAX_RULES) throw new Error('Filter list has too many rules');
  }
  if (rules.length < 100) throw new Error('Filter list did not contain enough valid domain rules');
  return rules;
}

function requestText(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 3) return reject(new Error('Too many filter-list redirects'));
    const req = https.request(url, {
      method: 'GET',
      headers: { 'User-Agent': 'Astarix-Browser/1.4 filter-update', Accept: 'text/plain' },
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).toString(); } catch (_) { return reject(new Error('Invalid redirect')); }
        const host = new URL(next).hostname.toLowerCase();
        const allowedRaw = host === 'raw.githubusercontent.com' && new URL(next).pathname.startsWith('/easylist/easylist/');
        if (next.protocol !== 'https:' || !(host === 'easylist.to' || host.endsWith('.easylist.to') || allowedRaw)) {
          return reject(new Error('Filter update redirected to an untrusted host'));
        }
        return resolve(requestText(next, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Filter update failed (HTTP ' + res.statusCode + ')')); }
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) { req.destroy(new Error('Filter list is too large')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error('Filter update timed out')));
    req.end();
  });
}

async function updateRules(cacheFile) {
  const text = await requestText(UPDATE_URL);
  const compiled = validateRules(parseEasyList(text));
  if (!compiled) throw new Error('Invalid filter list');
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  const tmp = cacheFile + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(compiled), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, cacheFile);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    throw err;
  }
  return { rules: new Set(compiled.rules), updatedAt: compiled.updatedAt, source: 'updated' };
}

module.exports = {
  RULESET_VERSION,
  BUILTIN_RULES: fallback,
  normalizeHost,
  matchesHost,
  isBlockedRequest,
  parseEasyList,
  validateRules,
  loadRules,
  updateRules,
};
