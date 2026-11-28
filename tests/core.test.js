const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const validation = require('../lib/validation');
const sessionStore = require('../lib/session-store');
const adblock = require('../lib/adblock');
const bookmarks = require('../lib/bookmarks');
const updater = require('../lib/updater');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astarix-unit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function loadBrowserModule(file, extra = {}) {
  const window = { Astarix: {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const context = vm.createContext({ window, self: window, URL, console, setTimeout, clearTimeout, ...extra });
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  return { window, context };
}

test('validation accepts only bounded HTTP(S) URLs and strips credential URLs from public copy', () => {
  assert.equal(validation.isHttpUrl('https://example.com/path?q=1'), true);
  assert.equal(validation.isHttpUrl('http://localhost:8080/'), true);
  for (const value of ['javascript:alert(1)', 'file:///C:/secret.pdf', 'https://', 'https://example.com/\nfoo', 'x'.repeat(2001)]) {
    assert.equal(validation.isHttpUrl(value), false, value);
  }
  assert.equal(validation.publicHttpUrl('https://user:pass@example.com/'), '');
  assert.equal(validation.hostnameOf('https://Sub.Example.COM./'), 'sub.example.com');
});

test('HTTPS-only canonicalization covers mixed-case schemes and preserves the path', () => {
  assert.equal(validation.canonicalHttpUrl('HTTP://Example.COM/path'), 'http://example.com/path');
  assert.equal(validation.httpsUrlOf(validation.canonicalHttpUrl('HTTP://Example.COM/path')), 'https://example.com/path');
  assert.equal(validation.canonicalHttpUrl('https://example.com'), 'https://example.com/');
  assert.equal(validation.canonicalHttpUrl('file:///C:/secret.pdf'), '');
  assert.equal(validation.canonicalHttpUrl('javascript:alert(1)'), '');
  assert.equal(validation.canonicalHttpUrl('x'.repeat(2001)), '');
});

test('session validation rejects corruption, duplicate ids, dangerous URLs and excess tabs', () => {
  const valid = {
    version: 1,
    activeTabId: 2,
    tabs: [
      { id: 1, url: 'https://example.com', title: 'Example', pinned: true },
      { id: 2, url: '', title: 'New Tab' },
    ],
  };
  const clean = {
    version: 1,
    activeTabId: valid.activeTabId,
    tabCounter: 2,
    tabs: valid.tabs.map(tab => ({ ...tab, pinned: tab.pinned === true })),
  };
  assert.deepEqual(validation.sanitizeSession(valid), clean);
  assert.equal(validation.sanitizeSession({ ...valid, tabs: [valid.tabs[0], valid.tabs[0]] }), null);
  assert.equal(validation.sanitizeSession({ ...valid, tabs: [{ id: 1, url: 'file:///secret', title: 'x' }] }), null);
  assert.equal(validation.sanitizeSession({ ...valid, tabs: Array.from({ length: 31 }, (_, i) => ({ id: i + 1, url: '', title: 'x' })) }), null);
  assert.equal(validation.sanitizeSession({ ...valid, activeTabId: 99 }).activeTabId, 1);
});

test('session persistence is atomic, bounded and corruption-safe', t => {
  const dir = tempDir(t);
  const file = path.join(dir, 'nested', 'session.json');
  const snapshot = { version: 1, activeTabId: 1, tabs: [{ id: 1, url: 'https://example.com', title: 'Example' }] };
  sessionStore.saveSession(file, snapshot);
  const normalized = { ...snapshot, tabCounter: 1, tabs: snapshot.tabs.map(tab => ({ ...tab, pinned: false })) };
  assert.deepEqual(sessionStore.loadSession(file), normalized);
  fs.writeFileSync(file, '{broken');
  assert.deepEqual(sessionStore.loadSession(file), sessionStore.emptySession());
  fs.writeFileSync(file, JSON.stringify({ version: 1, tabs: [{ id: 1, url: 'javascript:alert(1)', title: 'bad' }] }));
  assert.deepEqual(sessionStore.loadSession(file), sessionStore.emptySession());
  assert.equal(fs.readdirSync(path.dirname(file)).some(name => name.endsWith('.tmp')), false);
});

test('clear-data payloads use only supported Electron storage names', () => {
  const ok = validation.validateClearDataPayload({ storages: ['cookies', 'indexdb'], cache: true, history: true, historyRange: 'day' });
  assert.deepEqual(ok.storages, ['cookies', 'indexdb']);
  assert.equal(ok.clearCache, true);
  assert.equal(ok.clearHistory, true);
  assert.equal(validation.validateClearDataPayload({ storages: ['appcache'] }).error, 'Unknown storage type');
  assert.equal(validation.validateClearDataPayload({ storages: [], historyRange: 'all' }).error, 'No data categories selected');
  assert.equal(validation.validateClearDataPayload({ history: true, historyRange: 'forever' }).error, 'Invalid history time range');
});

test('ad/tracker blocking never blocks top-level navigation and honors trusted sites', () => {
  const rules = new Set(['doubleclick.net']);
  assert.equal(adblock.isBlockedRequest({ url: 'https://doubleclick.net/ad.js', resourceType: 'script' }, rules, []), true);
  assert.equal(adblock.isBlockedRequest({ url: 'https://sub.doubleclick.net/ad.js', resourceType: 'image' }, rules, []), true);
  assert.equal(adblock.isBlockedRequest({ url: 'https://doubleclick.net/', resourceType: 'main_frame' }, rules, []), false);
  assert.equal(adblock.isBlockedRequest({ url: 'https://doubleclick.net/ad.js', resourceType: 'script', initiator: 'https://trusted.example' }, rules, ['trusted.example']), false);
  assert.equal(adblock.isBlockedRequest({ url: 'https://ordinary.example/app.js', resourceType: 'script' }, rules, []), false);
});

test('filter updates accept domain anchors only and keep a validated local fallback', t => {
  const many = Array.from({ length: 100 }, (_, i) => `||ads${i}.example^`).join('\n');
  const parsed = adblock.parseEasyList('! comment\n' + many + '\n@@||except.example^\n||tracker.example^$third-party\nexample.com##.ad\n');
  assert.equal(parsed.length, 100);
  assert.equal(parsed[0], 'ads0.example');
  assert.throws(() => adblock.parseEasyList('||only-one.example^'), /enough valid/);
  const dir = tempDir(t);
  const file = path.join(dir, 'rules.json');
  const loaded = adblock.loadRules(file);
  assert.equal(loaded.source, 'builtin');
  assert.equal(loaded.rules.has('doubleclick.net'), true);
  fs.writeFileSync(file, JSON.stringify({ version: 1, updatedAt: Date.now(), rules: ['javascript:alert(1)'] }));
  assert.equal(adblock.loadRules(file).source, 'builtin');
});

test('bookmark format preserves folders, escapes text and rejects active files', () => {
  const list = bookmarks.normalizeBookmarks([
    { url: 'https://example.com/?a=1&b=2', title: '<News & "updates">', folderPath: ['Reading', 'Tech'] },
    { url: 'javascript:alert(1)', title: 'bad' },
    { url: 'https://example.com/?a=1&b=2', title: 'duplicate' },
  ]);
  assert.equal(list.length, 1);
  const output = bookmarks.serializeBookmarks(list);
  assert.match(output.html, /<H3>Reading<\/H3>/);
  assert.match(output.html, /<H3>Tech<\/H3>/);
  assert.match(output.html, /&lt;News &amp; &quot;updates&quot;&gt;/);
  assert.doesNotMatch(output.html, /javascript:/);
  assert.equal(bookmarks.validateBookmarkFile(output.html).ok, true);
  assert.match(bookmarks.validateBookmarkFile('<script>alert(1)</script><a href="https://example.com">x</a>').error, /active content/);
});

test('update comparison ignores invalid versions and orders stable/prerelease semver', () => {
  assert.equal(updater.isNewer('1.3.1', 'v1.4.0'), true);
  assert.equal(updater.isNewer('1.4.0', '1.4.0'), false);
  assert.equal(updater.isNewer('1.4.0', '1.3.9'), false);
  assert.equal(updater.isNewer('1.4.0-beta.2', '1.4.0'), true);
  assert.equal(updater.isNewer('1.4.0', '1.4.1-beta.1'), true);
  assert.equal(updater.isNewer('garbage', '9.0.0'), false);
});

test('renderer config sanitizes new settings and upgrades only HTTP URLs', () => {
  const storage = new Map();
  const localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };
  const { window } = loadBrowserModule(path.join(__dirname, '../renderer/core/config.js'), { localStorage });
  const C = window.Astarix.config;
  const settings = C.sanitizeSettings({ theme: 'invalid', keepAliveCap: 99, trustedSites: ['Good.Example', 'bad host'], translationLanguage: '<script>' });
  assert.equal(settings.theme, 'auto');
  assert.equal(settings.startup, 'session');
  assert.equal(settings.keepAliveCap, 3);
  assert.deepEqual(Array.from(settings.trustedSites), ['good.example']);
  assert.equal(settings.translationLanguage, 'en');
  // URLs are canonicalized once so HTTPS-only cannot be bypassed with an
  // uppercase scheme or a missing slash.
  assert.equal(C.upgradeToHttps('http://example.com'), 'https://example.com/');
  assert.equal(C.upgradeToHttps('HTTP://Example.COM/path'), 'https://example.com/path');
  assert.equal(C.upgradeToHttps('https://example.com'), 'https://example.com');
  assert.equal(C.normalizeInput('HTTP://Example.COM/path'), 'http://example.com/path');
  assert.equal(C.normalizeInput('javascript:alert(1)'), null);
});

test('translation provider returns a disclosed navigable URL without injecting HTML', () => {
  const configWindow = { Astarix: {} };
  const context = vm.createContext({ window: configWindow, self: configWindow, URL, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/core/config.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer/core/translation.js'), 'utf8'), context);
  const translation = configWindow.Astarix.translation;
  const result = translation.translate('https://example.com/article', { translationProvider: 'google-web', translationLanguage: 'fa' });
  assert.match(result.url, /^https:\/\/translate\.google\.com\/translate\?/);
  assert.match(result.url, /tl=fa/);
  assert.match(result.disclosure, /page URL/);
  assert.match(translation.translate('javascript:alert(1)', {}).error, /valid web page/);
  assert.match(translation.translate('https://example.com', { translationProvider: 'off' }).error, /Choose a translation provider/);

  // V-03 privacy: credentials, fragments and secret-looking query values
  // must never reach a third-party provider.
  const sensitive = 'https://user:pass@example.com/p?token=abc123&q=hello#access_token=xyz';
  const clean = translation.publicPageUrl(sensitive);
  assert.ok(!clean.includes('user:pass'));
  assert.ok(!clean.includes('#'));
  assert.ok(!clean.includes('abc123'));
  assert.ok(clean.includes('q=hello'));
  const forwarded = translation.translate(sensitive, { translationProvider: 'google-web' }).url;
  assert.ok(!decodeURIComponent(forwarded).includes('abc123'));
  assert.ok(!decodeURIComponent(forwarded).includes('access_token=xyz'));
  assert.match(translation.translate('https://example.com/' + 'a'.repeat(1975), {}).error, /too long/);
});

test('IPC action and release-link validators reject renderer-supplied paths and arbitrary URLs', () => {
  assert.deepEqual(validation.validateDownloadAction('pause', 'dl-abc123'), { action: 'pause', id: 'dl-abc123' });
  assert.equal(validation.validateDownloadAction('delete', 'dl-abc123').error, 'Unknown download action');
  assert.equal(validation.validateDownloadAction('open', '../../secret').error, 'Invalid download identifier');
  assert.equal(validation.validateReleaseUrl('https://github.com/mrlurix/astarix-browser/releases/tag/v1.4.0'), 'https://github.com/mrlurix/astarix-browser/releases/tag/v1.4.0');
  assert.equal(validation.validateReleaseUrl('https://evil.example/releases/tag/v1.4.0'), '');
  assert.equal(validation.validateReleaseUrl('file:///C:/secret'), '');
});
