'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');

const {
  screenManifest,
  isBroadHost,
  BLOCKED_PERMISSIONS,
  NOTABLE_PERMISSIONS,
} = require('../lib/extension-guard');
const { parseCrx, extractZip, LIMITS } = require('../lib/crx');
const {
  isValidExtensionId,
  extractId,
  downloadCrx,
  installFromCrx,
  readManifest,
  EXT_ID_RE,
} = require('../lib/store-client');
const { createZip, createCrx, crc32 } = require('./helpers/zip');

const EXTENSION_ID = 'ap'.repeat(16);
const BASE_MANIFEST = {
  manifest_version: 3,
  name: 'Test extension',
  version: '1.0.0',
};

function makeTempDir(t, prefix = 'astarix-security-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setLimits(t, overrides) {
  const previous = {};
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = LIMITS[key];
    LIMITS[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) LIMITS[key] = value;
  });
}

function crxWithFiles(files, options = {}) {
  return createCrx(createZip(files), options);
}

function manifestCrx(manifest = BASE_MANIFEST, options = {}) {
  const data = Object.prototype.hasOwnProperty.call(options, 'rawManifest')
    ? options.rawManifest
    : JSON.stringify(manifest);
  return crxWithFiles([{ name: 'manifest.json', data, method: 8 }], options);
}

function assertNoStaging(rootDir) {
  if (!fs.existsSync(rootDir)) return;
  const staging = fs.readdirSync(rootDir).filter((name) => name.startsWith('.staging-'));
  assert.deepEqual(staging, []);
}

function mockHttps(t, handler) {
  const calls = [];
  t.mock.method(https, 'request', (url, options, onResponse) => {
    const req = new EventEmitter();
    let destroyed = false;
    req.setTimeout = () => req;
    req.end = () => {
      calls.push({ url, options });
      queueMicrotask(() => handler({
        req,
        url,
        options,
        respond(status, headers = {}, chunks = []) {
          const res = new EventEmitter();
          res.statusCode = status;
          res.headers = headers;
          res.resume = () => {};
          onResponse(res);
          queueMicrotask(() => {
            if (destroyed) return;
            for (const chunk of chunks) {
              res.emit('data', Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            res.emit('end');
          });
        },
      }));
    };
    req.destroy = (error) => {
      if (destroyed) return;
      destroyed = true;
      if (error) req.emit('error', error);
    };
    return req;
  });
  return calls;
}

// ── extension-guard.js ─────────────────────────────────────────

test('screenManifest rejects missing, non-object and array manifests', () => {
  for (const manifest of [undefined, null, 'manifest', 42, true, []]) {
    const result = screenManifest(manifest);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid');
    assert.equal(result.error, 'Invalid manifest');
  }
});

test('screenManifest rejects every blocked required and optional permission', () => {
  assert.ok(BLOCKED_PERMISSIONS.size > 0);
  for (const field of ['permissions', 'optional_permissions']) {
    for (const permission of BLOCKED_PERMISSIONS) {
      const result = screenManifest({ ...BASE_MANIFEST, [field]: [permission] });
      assert.equal(result.ok, false, `${field}: ${permission}`);
      assert.equal(result.reason, 'dangerous-permission');
      assert.ok(result.error.includes(permission));
    }
  }

  const normalized = screenManifest({
    ...BASE_MANIFEST,
    optional_permissions: ['  DeBuGgEr  ', 123, null],
  });
  assert.equal(normalized.ok, false);
  assert.equal(normalized.reason, 'dangerous-permission');
  assert.match(normalized.error, /debugger/);
});

test('dangerous permissions take precedence over broad access checks', () => {
  const result = screenManifest({
    ...BASE_MANIFEST,
    permissions: ['proxy'],
    host_permissions: ['<all_urls>'],
    content_scripts: [{ matches: ['*://*/*'], js: ['inject.js'] }],
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'dangerous-permission');
});

test('isBroadHost recognizes all wildcard-only URL spellings', () => {
  const broad = [
    '<all_urls>',
    '*',
    '  <ALL_URLS>  ',
    '*://*/*',
    '*://*',
    'http://*/*',
    'https://*/*',
    'file:///*',
    'file:///',
    'ftp://*/*',
    'ws://*/*',
    'https://*.com/*',
    'https://*.co.uk/*',
    'https://*.appspot.com/*',
    'https://*.vercel.app/*',
    'https://*.workers.dev/*',
    'https://*.com.uy/*',
    'https://*.co.th/*',
    'https://*/example.com/*',
  ];
  for (const pattern of broad) assert.equal(isBroadHost(pattern), true, pattern);

  const specific = [
    '',
    null,
    undefined,
    42,
    'https://example.com/*',
    'https://*.example.com/*',
    'http://localhost/*',
    'file:///C:/extensions/*',
    'not a URL',
  ];
  for (const pattern of specific) assert.equal(isBroadHost(pattern), false, String(pattern));
});

test('screenManifest rejects a content script whose matches are all broad', () => {
  const result = screenManifest({
    ...BASE_MANIFEST,
    content_scripts: [{ matches: ['*://*/*', ' https://*/* '], js: ['inject.js'] }],
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'broad-content-script');
  assert.match(result.error, /every website/);
});

test('screenManifest rejects broad content-script matches even when mixed with a specific site', () => {
  const manifests = [
    { content_scripts: [{ matches: ['<all_urls>', 'https://example.com/*'] }] },
    { content_scripts: [{ matches: ['https://*.com/*'] }] },
  ];
  for (const partial of manifests) {
    const result = screenManifest({ ...BASE_MANIFEST, ...partial });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'broad-content-script');
  }
});

test('screenManifest allows empty and malformed content-script match lists but checks later scripts', () => {
  const manifests = [
    { content_scripts: [{ matches: [] }] },
    { content_scripts: [{ matches: 'not-an-array' }] },
    { content_scripts: [null, {}] },
    { content_scripts: 'not-an-array' },
  ];
  for (const partial of manifests) {
    const result = screenManifest({ ...BASE_MANIFEST, ...partial });
    assert.equal(result.ok, true);
    assert.notEqual(result.reason, 'broad-content-script');
  }

  const laterScript = screenManifest({
    ...BASE_MANIFEST,
    content_scripts: [
      { matches: ['https://example.com/*'] },
      { matches: ['file:///*'] },
    ],
  });
  assert.equal(laterScript.ok, false);
  assert.equal(laterScript.reason, 'broad-content-script');
});

test('broad host permissions require consent and expose only specific allowed hosts', () => {
  const name = 'N'.repeat(120);
  const result = screenManifest({
    ...BASE_MANIFEST,
    name,
    permissions: ['tabs', 'storage', 'cookies'],
    optional_permissions: ['history'],
    host_permissions: ['<all_urls>', 'https://example.com/*'],
    optional_host_permissions: [' *://*/* '],
  });

  assert.equal(result.ok, true);
  assert.equal(result.needsConsent, true);
  assert.deepEqual(result.consent.hosts, ['<all_urls>', '*://*/*']);
  assert.deepEqual(result.consent.notable, ['tabs', 'cookies', 'history']);
  assert.equal(result.consent.name, name.slice(0, 100));
  assert.deepEqual(result.allowedHosts, ['https://example.com/*']);
  assert.deepEqual(result.allowedPermissions, ['tabs', 'storage', 'cookies', 'history']);
});

test('consent host and notable lists are bounded to ten entries', () => {
  const result = screenManifest({
    ...BASE_MANIFEST,
    permissions: Array(12).fill('tabs'),
    host_permissions: Array(12).fill('<all_urls>'),
  });
  assert.equal(result.needsConsent, true);
  assert.equal(result.consent.hosts.length, 10);
  assert.equal(result.consent.notable.length, 10);
});

test('device, location and unknown permissions cannot install silently', () => {
  for (const permission of ['geolocation', 'usb', 'serial', 'bluetooth', 'hid', 'socket', 'systemInformation', 'audioCapture', 'someFuturePermission']) {
    const result = screenManifest({ ...BASE_MANIFEST, permissions: [permission] });
    assert.equal(result.ok, true, permission);
    assert.equal(result.needsConsent, true, permission);
    assert.deepEqual(result.consent.notable, [permission]);
  }
});

test('notable permissions alone require consent and harmless manifests do not', () => {
  assert.ok(NOTABLE_PERMISSIONS.size > 0);
  const notable = screenManifest({ ...BASE_MANIFEST, permissions: ['activeTab', 'scripting'] });
  assert.equal(notable.ok, true);
  assert.equal(notable.needsConsent, true);
  assert.deepEqual(notable.consent.notable, ['activeTab', 'scripting']);
  assert.equal(notable.consent.mv3, true);

  const harmless = screenManifest({
    ...BASE_MANIFEST,
    permissions: ['storage'],
    host_permissions: ['https://example.com/*'],
  });
  assert.equal(harmless.ok, true);
  assert.equal(harmless.needsConsent, false);
  assert.equal(harmless.consent, null);
  assert.deepEqual(harmless.allowedPermissions, ['storage']);
  assert.deepEqual(harmless.allowedHosts, ['https://example.com/*']);
});

// ── crx.js: CRX envelope ───────────────────────────────────────

test('parseCrx returns the exact ZIP payload for CRX2 and CRX3', () => {
  const zip = createZip([{ name: 'manifest.json', data: '{}' }]);
  const v3 = createCrx(zip, { version: 3, header: Buffer.from([1, 2, 3]) });
  const v2 = createCrx(zip, {
    version: 2,
    publicKey: Buffer.from('public-key'),
    signature: Buffer.from('signature'),
  });

  const parsed3 = parseCrx(v3);
  assert.equal(parsed3.version, 3);
  assert.deepEqual(parsed3.zip, zip);

  const parsed2 = parseCrx(v2);
  assert.equal(parsed2.version, 2);
  assert.deepEqual(parsed2.zip, zip);
});

test('parseCrx rejects malformed, unsupported and out-of-bounds envelopes', () => {
  const zip = createZip([]);
  const badMagic = createCrx(zip);
  badMagic.write('Nope', 0, 'latin1');

  const badV3Size = createCrx(zip);
  badV3Size.writeUInt32LE(0xffffffff, 8);

  const badV2Size = createCrx(zip, { version: 2 });
  badV2Size.writeUInt32LE(0xffffffff, 8);

  const cases = [
    ['non-buffer', 'Cr24'],
    ['too small', Buffer.alloc(15)],
    ['bad magic', badMagic],
    ['unsupported version', createCrx(zip, { version: 99 })],
    ['CRX3 header past payload', badV3Size],
    ['CRX2 header past payload', badV2Size],
  ];
  for (const [label, value] of cases) {
    assert.throws(() => parseCrx(value), undefined, label);
  }
});

// ── crx.js: safe extraction ────────────────────────────────────

test('extractZip handles stored/deflated files, directories and empty files', (t) => {
  const dest = path.join(makeTempDir(t), 'output');
  const manifest = JSON.stringify(BASE_MANIFEST);
  const background = 'console.log("background");\n'.repeat(20);
  const zip = createZip([
    { name: '_locales/', data: '', method: 0, mode: 0o040755 },
    { name: '_locales/en/messages.json', data: '{}', method: 0 },
    { name: 'manifest.json', data: manifest, method: 0 },
    { name: 'background.js', data: background, method: 8 },
    { name: 'empty.txt', data: Buffer.alloc(0), method: 0 },
  ]);

  const result = extractZip(zip, dest);
  assert.deepEqual(result, {
    files: 4,
    bytes: Buffer.byteLength(manifest) + Buffer.byteLength(background) + 2,
  });
  assert.equal(fs.readFileSync(path.join(dest, 'manifest.json'), 'utf8'), manifest);
  assert.equal(fs.readFileSync(path.join(dest, 'background.js'), 'utf8'), background);
  assert.equal(fs.readFileSync(path.join(dest, 'empty.txt')).length, 0);
  assert.equal(fs.statSync(path.join(dest, '_locales')).isDirectory(), true);
});

test('extractZip creates the destination for an empty archive', (t) => {
  const dest = path.join(makeTempDir(t), 'empty-output');
  assert.deepEqual(extractZip(createZip([]), dest), { files: 0, bytes: 0 });
  assert.equal(fs.statSync(dest).isDirectory(), true);
});

const unsafeNames = [
  ['parent traversal', '../escape.txt', /escapes the extraction directory/],
  ['nested parent traversal', 'nested/../../escape.txt', /escapes the extraction directory/],
  ['normalized parent traversal', './../escape.txt', /escapes the extraction directory/],
  ['POSIX absolute path', '/absolute.txt', /absolute path/],
  ['UNC absolute path', '//server/share/file.txt', /absolute path/],
  ['drive-qualified path', 'C:/drive.txt', /colon/],
  ['backslash traversal', '..\\escape.txt', /backslashes/],
  ['backslash path', 'folder\\file.txt', /backslashes/],
  ['ADS on a file', 'manifest.json:stream', /colon/],
  ['ADS in a nested file', 'folder/file:stream', /colon/],
  ['trailing dot', 'manifest.json.', /ends with a dot or space/],
  ['trailing space', 'manifest.json ', /ends with a dot or space/],
  ['trailing dot in a parent component', 'folder./manifest.json', /ends with a dot or space/],
  ['trailing space in a parent component', 'folder /manifest.json', /ends with a dot or space/],
  ['null byte', 'bad\0name', /null byte/],
  ['overlong path', 'a'.repeat(LIMITS.MAX_PATH_LENGTH + 1), /path too long/],
  ['excessive depth', Array(LIMITS.MAX_DEPTH + 1).fill('d').join('/') + '/file', /nested too deeply/],
];

for (const [label, name, expected] of unsafeNames) {
  test(`extractZip rejects ${label}`, (t) => {
    const sandbox = makeTempDir(t);
    const dest = path.join(sandbox, 'extract');
    const zip = createZip([{ name, data: 'hostile' }]);
    assert.throws(() => extractZip(zip, dest), expected);
    assert.equal(fs.existsSync(path.join(sandbox, 'escape.txt')), false);
  });
}

const specialModes = [
  ['symlink', 0o120777, /symlink/],
  ['FIFO', 0o010644, /special file/],
  ['character device', 0o020644, /special file/],
  ['block device', 0o060644, /special file/],
  ['socket', 0o140644, /special file/],
];

for (const [label, mode, expected] of specialModes) {
  test(`extractZip rejects a ZIP ${label}`, (t) => {
    const dest = path.join(makeTempDir(t), 'extract');
    const zip = createZip([{ name: 'special-entry', data: 'target', mode }]);
    assert.throws(() => extractZip(zip, dest), expected);
    assert.equal(fs.existsSync(path.join(dest, 'special-entry')), false);
  });
}

test('extractZip rejects invalid local headers and local data bounds', async (t) => {
  const cases = [
    ['bad local signature', { localSignature: 0 }, /Corrupt ZIP local header/],
    ['local offset outside archive', { localOffset: 0xffffffff }, /Corrupt ZIP local header/],
    ['compressed data past end', { compressedSize: 0xffffffff }, /Corrupt ZIP data/],
    ['local name past end', { localNameLength: 0xffff }, /Corrupt ZIP data/],
    ['local extra field past end', { localExtraLength: 0xffff }, /Corrupt ZIP data/],
  ];

  for (const [label, overrides, expected] of cases) {
    await t.test(label, (t) => {
      const dest = path.join(makeTempDir(t), 'extract');
      const zip = createZip([{ name: 'file.txt', data: 'payload', ...overrides }]);
      assert.throws(() => extractZip(zip, dest), expected);
    });
  }
});

test('extractZip rejects corrupt central directories and unsupported methods', (t) => {
  const cases = [
    ['no EOCD', createZip([{ name: 'file', data: 'x' }]).subarray(0, 20), /no end-of-directory record/],
    ['bad EOCD signature', createZip([], { eocdSignature: 0 }), /no end-of-directory record/],
    ['central offset past end', createZip([], { centralOffset: 0xffffffff }), /Corrupt ZIP central directory/],
    ['central size past end', createZip([], { centralSize: 0xffffffff }), /Corrupt ZIP central directory/],
    ['bad central entry signature', createZip([{ name: 'file', data: 'x', centralSignature: 0 }]), /Corrupt ZIP central directory entry/],
    ['missing central entry', createZip([{ name: 'file', data: 'x' }], { entryCount: 2 }), /Corrupt ZIP entry/],
    ['unsupported compression', createZip([{ name: 'file', data: 'x', method: 99 }]), /Unsupported ZIP compression method 99/],
  ];

  for (const [label, zip, expected] of cases) {
    const dest = path.join(makeTempDir(t), label.replaceAll(' ', '-'));
    assert.throws(() => extractZip(zip, dest), expected, label);
  }
});

test('extractZip enforces the production entry-count limit before extraction', (t) => {
  const dest = path.join(makeTempDir(t), 'extract');
  const entries = Array.from({ length: LIMITS.MAX_ENTRIES + 1 }, (_, i) => ({
    name: `file-${i}`,
    data: '',
  }));
  assert.throws(() => extractZip(createZip(entries), dest), /too many entries/);
  assert.equal(fs.existsSync(dest), false);
});

test('extractZip rejects a declared per-file size above the production cap', (t) => {
  const dest = path.join(makeTempDir(t), 'extract');
  const zip = createZip([{
    name: 'bomb.txt',
    data: 'small',
    uncompressedSize: LIMITS.MAX_FILE_BYTES + 1,
  }]);
  assert.throws(() => extractZip(zip, dest), /entry is too large/);
});

test('extractZip rejects declared total expansion above the production cap', (t) => {
  const dest = path.join(makeTempDir(t), 'extract');
  const entries = Array.from({ length: 5 }, (_, i) => ({
    name: `bomb-${i}.txt`,
    data: 'small',
    uncompressedSize: LIMITS.MAX_FILE_BYTES,
  }));
  assert.throws(() => extractZip(createZip(entries), dest), /oversized amount of data/);
});

test('extractZip checks real stored bytes when the declared size is forged small', (t) => {
  setLimits(t, { MAX_FILE_BYTES: 4 });
  const dest = path.join(makeTempDir(t), 'extract');
  const zip = createZip([{ name: 'forged.txt', data: '12345', uncompressedSize: 1 }]);
  assert.throws(() => extractZip(zip, dest), /entry is too large/);
  assert.equal(fs.existsSync(path.join(dest, 'forged.txt')), false);
});

test('extractZip bounds real deflated output when the declared size is forged small', (t) => {
  setLimits(t, { MAX_FILE_BYTES: 1024 });
  const dest = path.join(makeTempDir(t), 'extract');
  const zip = createZip([{
    name: 'forged.txt',
    data: Buffer.alloc(1025, 0x41),
    method: 8,
    uncompressedSize: 1,
  }]);
  assert.throws(() => extractZip(zip, dest), /could not be decompressed/);
});

test('extractZip enforces the real-byte aggregate budget against forged-small sizes', (t) => {
  setLimits(t, { MAX_FILE_BYTES: 4096, MAX_TOTAL_BYTES: 6144 });
  const dest = path.join(makeTempDir(t), 'extract');
  const zip = createZip([
    { name: 'first.txt', data: Buffer.alloc(4096, 0x41), method: 8, uncompressedSize: 1 },
    { name: 'second.txt', data: Buffer.alloc(4096, 0x42), method: 8, uncompressedSize: 1 },
  ]);

  assert.throws(() => extractZip(zip, dest), /oversized amount of data/);
  assert.equal(fs.readFileSync(path.join(dest, 'first.txt')).length, 4096);
  assert.equal(fs.existsSync(path.join(dest, 'second.txt')), false);
});

// ── store-client.js: extension IDs ─────────────────────────────

test('isValidExtensionId and EXT_ID_RE accept exactly 32 lowercase a-p chars', () => {
  assert.equal(EXT_ID_RE.test(EXTENSION_ID), true);
  assert.equal(isValidExtensionId(EXTENSION_ID), true);
  assert.equal(isValidExtensionId('a'.repeat(32)), true);
  assert.equal(isValidExtensionId('p'.repeat(32)), true);

  const invalid = [
    undefined,
    null,
    123,
    '',
    'a'.repeat(31),
    'a'.repeat(33),
    'q'.repeat(32),
    'A'.repeat(32),
    `${EXTENSION_ID} `,
    ` ${EXTENSION_ID}`,
    `${EXTENSION_ID.slice(0, 16)}-${EXTENSION_ID.slice(16)}`,
    `https://chromewebstore.google.com/detail/name/${EXTENSION_ID}`,
  ];
  for (const id of invalid) assert.equal(isValidExtensionId(id), false, String(id));
});

test('extractId accepts raw IDs and common Chrome Web Store URL forms', () => {
  const urls = [
    EXTENSION_ID,
    `  ${EXTENSION_ID}\n`,
    `https://chromewebstore.google.com/detail/name/${EXTENSION_ID}`,
    `https://chrome.google.com/webstore/detail/name/${EXTENSION_ID}`,
    `https://chromewebstore.google.com/detail/${EXTENSION_ID}`,
    `https://chrome.google.com/webstore/detail/${EXTENSION_ID}`,
    `https://CHROMEWEBSTORE.GOOGLE.COM/detail/name/${EXTENSION_ID}?hl=en#review`,
    `http://chrome.google.com/webstore/detail/name/${EXTENSION_ID}/`,
  ];
  for (const input of urls) assert.equal(extractId(input), EXTENSION_ID, input);
});

test('extractId rejects malformed raw IDs and oversized input', () => {
  const invalid = [
    undefined,
    null,
    {},
    '',
    'a'.repeat(31),
    'a'.repeat(33),
    'q'.repeat(32),
    'A'.repeat(32),
    `${EXTENSION_ID}\nextra`,
    'x'.repeat(501),
  ];
  for (const input of invalid) assert.equal(extractId(input), null, String(input));
});

test('extractId requires an exact ID segment on an actual store URL', async (t) => {
  const invalid = [
    ['33-character URL ID', `https://chromewebstore.google.com/detail/name/${'a'.repeat(33)}`],
    ['invalid suffix after 32 chars', `https://chromewebstore.google.com/detail/name/${EXTENSION_ID}q`],
    ['lookalike host', `https://chromewebstore.google.com.evil.example/detail/name/${EXTENSION_ID}`],
    ['store URL embedded in a query', `https://example.invalid/?next=https://chromewebstore.google.com/detail/name/${EXTENSION_ID}`],
  ];
  for (const [label, input] of invalid) {
    await t.test(label, () => assert.equal(extractId(input), null));
  }
});

// ── store-client.js: download transport ────────────────────────

test('downloadCrx validates the ID before making a request', async (t) => {
  const calls = mockHttps(t, () => assert.fail('request should not be made'));
  for (const id of ['', 'a'.repeat(31), 'q'.repeat(32), '../secret']) {
    await assert.rejects(downloadCrx(id), /Invalid extension ID/);
  }
  assert.equal(calls.length, 0);
});

test('downloadCrx requests the fixed HTTPS Google endpoint with a validated ID', async (t) => {
  const payload = Buffer.from('fake-crx');
  const calls = mockHttps(t, ({ respond }) => respond(200, {}, [payload]));
  const result = await downloadCrx(EXTENSION_ID);

  assert.deepEqual(result, payload);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://clients2.google.com');
  assert.equal(url.pathname, '/service/update2/crx');
  assert.equal(url.searchParams.get('response'), 'redirect');
  assert.equal(url.searchParams.get('acceptformat'), 'crx2,crx3');
  assert.equal(url.searchParams.get('x'), `id=${EXTENSION_ID}&installsource=ondemand&uc`);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.headers.Accept, '*/*');
  assert.match(calls[0].options.headers['User-Agent'], /Mozilla/);
});

test('downloadCrx follows relative redirects only on allowed Google hosts', async (t) => {
  const payload = Buffer.from('redirected-crx');
  const calls = mockHttps(t, ({ respond }) => {
    if (calls.length === 1) respond(302, { location: '/download/package' });
    else respond(200, {}, [payload]);
  });
  assert.deepEqual(await downloadCrx(EXTENSION_ID), payload);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1].url).origin, 'https://clients2.google.com');
});

test('downloadCrx refuses redirects off the Google download host', async (t) => {
  const calls = mockHttps(t, ({ respond }) => respond(302, {
    location: 'https://evil.example/package.crx',
  }));
  await assert.rejects(downloadCrx(EXTENSION_ID), /Redirected off the Google download host/);
  assert.equal(calls.length, 1);
});

test('downloadCrx caps the redirect chain', async (t) => {
  const calls = mockHttps(t, ({ respond }) => respond(302, {
    location: '/next',
  }));
  await assert.rejects(downloadCrx(EXTENSION_ID), /Too many redirects/);
  assert.equal(calls.length, 6);
});

test('downloadCrx rejects empty, unavailable and non-200 responses', async (t) => {
  await t.test('empty body', async (t) => {
    mockHttps(t, ({ respond }) => respond(200, {}, []));
    await assert.rejects(downloadCrx(EXTENSION_ID), /empty package/);
  });
  await t.test('HTTP 204', async (t) => {
    mockHttps(t, ({ respond }) => respond(204));
    await assert.rejects(downloadCrx(EXTENSION_ID), /returned no package/);
  });
  await t.test('HTTP 404', async (t) => {
    mockHttps(t, ({ respond }) => respond(404));
    await assert.rejects(downloadCrx(EXTENSION_ID), /Download failed \(HTTP 404\)/);
  });
});

test('downloadCrx enforces MAX_CRX_BYTES while streaming', async (t) => {
  setLimits(t, { MAX_CRX_BYTES: 4 });
  mockHttps(t, ({ respond }) => respond(200, {}, [Buffer.from('ab'), Buffer.from('cde')]));
  await assert.rejects(downloadCrx(EXTENSION_ID), /Downloaded package is too large/);
});

// ── store-client.js: manifest and staging lifecycle ────────────

test('readManifest reads valid JSON and rejects missing, oversized or invalid manifests', (t) => {
  const dir = makeTempDir(t);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(BASE_MANIFEST));
  assert.deepEqual(readManifest(dir), BASE_MANIFEST);

  fs.rmSync(path.join(dir, 'manifest.json'));
  assert.throws(() => readManifest(dir), /no manifest\.json/);

  fs.writeFileSync(path.join(dir, 'manifest.json'), '{');
  assert.throws(() => readManifest(dir), SyntaxError);

  fs.writeFileSync(path.join(dir, 'manifest.json'), ' '.repeat(100 * 1024 + 1));
  assert.throws(() => readManifest(dir), /manifest\.json is too large/);
});

test('installFromCrx installs atomically, removes stale staging folders and reports metadata', (t) => {
  const sandbox = makeTempDir(t);
  const root = path.join(sandbox, 'store-extensions');
  const target = path.join(root, EXTENSION_ID);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'old.txt'), 'old');
  fs.mkdirSync(path.join(root, '.staging-old-1'), { recursive: true });
  fs.writeFileSync(path.join(root, '.staging-old-1', 'partial'), 'x');
  fs.mkdirSync(path.join(root, `.staging-${EXTENSION_ID}-stale`), { recursive: true });

  const manifest = {
    ...BASE_MANIFEST,
    name: 'N'.repeat(120),
    version: 'V'.repeat(30),
    permissions: ['storage'],
    host_permissions: ['https://example.com/*'],
  };
  const result = installFromCrx(EXTENSION_ID, manifestCrx(manifest), root);

  assert.equal(result.error, undefined);
  assert.equal(result.id, EXTENSION_ID);
  assert.equal(result.name, 'N'.repeat(100));
  assert.equal(result.version, 'V'.repeat(20));
  assert.equal(result.path, target);
  assert.equal(result.crxVersion, 3);
  assert.equal(result.needsConsent, false);
  assert.deepEqual(result.permissions, ['storage']);
  assert.deepEqual(result.hosts, ['https://example.com/*']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8')), manifest);
  assert.equal(fs.existsSync(path.join(target, 'old.txt')), false);
  assertNoStaging(root);
});

test('installFromCrx supports CRX2 packages', (t) => {
  const root = path.join(makeTempDir(t), 'store-extensions');
  const crx = manifestCrx(BASE_MANIFEST, {
    version: 2,
    publicKey: Buffer.from('key'),
    signature: Buffer.from('sig'),
  });
  const result = installFromCrx(EXTENSION_ID, crx, root);
  assert.equal(result.error, undefined);
  assert.equal(result.crxVersion, 2);
  assert.equal(result.path, path.join(root, EXTENSION_ID));
  assertNoStaging(root);
});

test('installFromCrx rejects invalid IDs without creating the root', (t) => {
  const root = path.join(makeTempDir(t), 'not-created');
  for (const id of ['', 'a'.repeat(31), 'q'.repeat(32), '../escape']) {
    const result = installFromCrx(id, manifestCrx(), root);
    assert.deepEqual(result, { error: 'Invalid extension ID' });
  }
  assert.equal(fs.existsSync(root), false);
});

test('installFromCrx removes broad-host packages until consent is granted', (t) => {
  const root = path.join(makeTempDir(t), 'store-extensions');
  const manifest = {
    ...BASE_MANIFEST,
    host_permissions: ['<all_urls>', 'https://example.com/*'],
  };
  const crx = manifestCrx(manifest);

  const pending = installFromCrx(EXTENSION_ID, crx, root);
  assert.equal(pending.needsConsent, true);
  assert.deepEqual(pending.consent.hosts, ['<all_urls>']);
  assert.equal(fs.existsSync(path.join(root, EXTENSION_ID)), false);
  assertNoStaging(root);

  const allowed = installFromCrx(EXTENSION_ID, crx, root, { allowBroadHost: true });
  assert.equal(allowed.error, undefined);
  assert.equal(allowed.needsConsent, false);
  assert.deepEqual(allowed.hosts, ['https://example.com/*']);
  assert.equal(fs.existsSync(path.join(root, EXTENSION_ID, 'manifest.json')), true);
  assertNoStaging(root);
});

test('installFromCrx also requires consent for notable permissions', (t) => {
  const root = path.join(makeTempDir(t), 'store-extensions');
  const result = installFromCrx(EXTENSION_ID, manifestCrx({
    ...BASE_MANIFEST,
    permissions: ['tabs'],
  }), root);
  assert.equal(result.needsConsent, true);
  assert.deepEqual(result.consent.notable, ['tabs']);
  assert.equal(result.consent.mv3, true);
  assert.equal(fs.existsSync(path.join(root, EXTENSION_ID)), false);
  assertNoStaging(root);
});

test('installFromCrx removes packages rejected by manifest screening', (t) => {
  const root = path.join(makeTempDir(t), 'store-extensions');
  const result = installFromCrx(EXTENSION_ID, manifestCrx({
    ...BASE_MANIFEST,
    permissions: ['debugger'],
  }), root);
  assert.equal(result.reason, 'dangerous-permission');
  assert.match(result.error, /debugger/);
  assert.equal(fs.existsSync(path.join(root, EXTENSION_ID)), false);
  assertNoStaging(root);
});

test('installFromCrx removes packages with missing or invalid manifests', async (t) => {
  await t.test('missing manifest', (t) => {
    const root = path.join(makeTempDir(t), 'store-extensions');
    const result = installFromCrx(EXTENSION_ID, crxWithFiles([
      { name: 'readme.txt', data: 'no manifest' },
    ]), root);
    assert.match(result.error, /no manifest\.json/);
    assert.equal(fs.existsSync(path.join(root, EXTENSION_ID)), false);
    assertNoStaging(root);
  });

  await t.test('invalid JSON', (t) => {
    const root = path.join(makeTempDir(t), 'store-extensions');
    const result = installFromCrx(EXTENSION_ID, manifestCrx(BASE_MANIFEST, {
      rawManifest: '{',
    }), root);
    assert.ok(result.error);
    assert.equal(fs.existsSync(path.join(root, EXTENSION_ID)), false);
    assertNoStaging(root);
  });
});

test('installFromCrx cleans its scratch folder and preserves the old install on extraction failure', (t) => {
  const sandbox = makeTempDir(t);
  const root = path.join(sandbox, 'store-extensions');
  const target = path.join(root, EXTENSION_ID);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'working.txt'), 'previous working copy');

  const badCrx = crxWithFiles([{ name: '../escape.txt', data: 'hostile' }]);
  const result = installFromCrx(EXTENSION_ID, badCrx, root);
  assert.match(result.error, /escapes the extraction directory/);
  assert.equal(fs.readFileSync(path.join(target, 'working.txt'), 'utf8'), 'previous working copy');
  assert.equal(fs.existsSync(path.join(sandbox, 'escape.txt')), false);
  assertNoStaging(root);
});

test('installFromCrx cleans its scratch folder after a malformed CRX', (t) => {
  const root = path.join(makeTempDir(t), 'store-extensions');
  const result = installFromCrx(EXTENSION_ID, Buffer.from('not a crx'), root);
  assert.match(result.error, /CRX file is too small/);
  assert.deepEqual(fs.readdirSync(root), []);
  assertNoStaging(root);
});

test('ZIP helper computes standard CRC32 values', () => {
  assert.equal(crc32('123456789'), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
  const bytes = Buffer.from('Astarix');
  assert.equal(zlib.crc32(bytes), crc32(bytes));
});
