'use strict';

// Task 010 — Main-process-owned page consent.
// These tests document the security properties that V-04 requires. They are
// written against the intended API and are expected to fail before the fix.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AIStorage } = require('../lib/ai/ai-storage');
const { AIManager } = require('../lib/ai/ai-manager');

function loadConsentManager() {
  let loaded;
  try {
    loaded = require('../lib/ai/consent-manager');
  } catch (error) {
    assert.fail('ConsentManager module is missing: ' + error.message);
  }
  assert.ok(loaded && typeof loaded.ConsentManager === 'function', 'ConsentManager export is missing');
  return loaded.ConsentManager;
}

function fakeCrypto() {
  let counter = 0;
  return {
    randomBytes(size) {
      counter += 1;
      const bytes = Buffer.alloc(size);
      bytes.writeUInt32BE(counter, 0);
      return bytes;
    },
  };
}

function makeConsent(options = {}) {
  const ConsentManager = loadConsentManager();
  let now = 1000000;
  const manager = new ConsentManager({
    crypto: fakeCrypto(),
    now: () => now,
    ttlMs: options.ttlMs === undefined ? 60000 : options.ttlMs,
  });
  return { manager, advance: ms => { now += ms; } };
}

function context(overrides = {}) {
  return Object.assign({
    requestId: 'req-1',
    mode: 'ask',
    messages: [{ role: 'user', content: 'hello' }],
    page: { text: 'page alpha', url: 'https://site.test/a' },
    providerId: 'openai-compatible',
    model: 'm1',
    tabId: 7,
  }, overrides);
}

function grant(consent, ctx) {
  const begin = consent.begin(ctx.requestId, ctx.tabId);
  assert.equal(begin.ok, true, begin.error);
  const result = consent.approve(ctx.requestId, ctx, ctx.tabId);
  assert.equal(result.ok, true, result.error);
  return result.token;
}

// ── 1. درخواست بدون رضایت ─────────────────────────────────────
test('a request without any token is refused', () => {
  const { manager } = makeConsent();
  const result = manager.consume('', context());
  assert.equal(result.ok, false);
  assert.equal(result.error, 'Page consent is required');
});

// ── 2. Consent جعلی از Renderer ───────────────────────────────
test('a forged renderer token is refused', () => {
  const { manager } = makeConsent();
  const forged = manager.consume('ffffffffffffffff', context());
  assert.equal(forged.ok, false);
  const real = grant(manager, context());
  const swapped = manager.consume(real, context({ requestId: 'req-forged' }));
  assert.equal(swapped.ok, false);
});

// ── 3. Token منقضیشده ────────────────────────────────────────
test('an expired token is refused even before reuse', () => {
  const { manager, advance } = makeConsent();
  const token = grant(manager, context());
  advance(60001);
  const result = manager.consume(token, context());
  assert.equal(result.ok, false);
  assert.match(result.error, /expired|no longer valid/i);
});

// ── 4. Replay ─────────────────────────────────────────────────
test('a valid token is single use', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  assert.equal(manager.consume(token, context()).ok, true);
  const replay = manager.consume(token, context());
  assert.equal(replay.ok, false);
  assert.match(replay.error, /required|invalid/i);
});

// ── 5. تغییر محتوای صفحه ─────────────────────────────────────
test('page text changed after approval invalidates consent', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  const changed = manager.consume(token, context({
    page: { text: 'changed content', url: 'https://site.test/a' },
  }));
  assert.equal(changed.ok, false);
  assert.match(changed.error, /does not match/i);
});

// ── 6. تغییر URL ──────────────────────────────────────────────
test('page URL changed after approval invalidates consent', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  const changed = manager.consume(token, context({
    page: { text: 'page alpha', url: 'https://site.test/other' },
  }));
  assert.equal(changed.ok, false);
  assert.match(changed.error, /does not match/i);
});

// ── 7. تأیید مستقیم توسط Renderer ────────────────────────────
test('approval without a pending main-process request is impossible', () => {
  const { manager } = makeConsent();
  const result = manager.approve('req-never-started', context(), 7);
  assert.equal(result.ok, false);
  assert.match(result.error, /no pending/i);
});

// ── 8. درخواست همزمان و تکراری ───────────────────────────────
test('duplicate pending request ids are rejected but distinct ids are allowed', () => {
  const { manager } = makeConsent();
  assert.equal(manager.begin('req-1', 7).ok, true);
  const duplicate = manager.begin('req-1', 7);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already pending/i);
  assert.equal(manager.begin('req-2', 8).ok, true);
});

// ── 9. لغو Consent ───────────────────────────────────────────
test('cancelled consent cannot be approved or consumed', () => {
  const { manager } = makeConsent();
  assert.equal(manager.begin('req-1', 7).ok, true);
  assert.equal(manager.cancel('req-1').ok, true);
  assert.equal(manager.approve('req-1', context(), 7).ok, false);
  assert.equal(manager.consume('anything', context()).ok, false);
});

// ── 10. بستهشدن تب ───────────────────────────────────────────
test('cancelling after approval invalidates an already issued token', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  assert.equal(manager.cancel('req-1').ok, true);
  assert.equal(manager.consume(token, context()).ok, false);
});

test('closing a tab clears its pending and issued consents', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  assert.equal(manager.begin('req-2', 7).ok, true);
  assert.equal(manager.clearTab(7).ok, true);
  assert.equal(manager.consume(token, context()).ok, false);
  assert.equal(manager.approve('req-2', context({ requestId: 'req-2' }), 7).ok, false, 'pending request was released');
  assert.equal(manager.begin('req-3', 7).ok, true);
});

// ── 11. تغییر Provider یا Model ──────────────────────────────
test('provider or model change after approval invalidates consent', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  assert.equal(manager.consume(token, context({ providerId: 'other-adapter' })).ok, false);
  const second = grant(manager, context({ requestId: 'req-2' }));
  assert.equal(manager.consume(second, context({ model: 'm2' })).ok, false);
});

// ── 12. خطای IPC ─────────────────────────────────────────────
test('a failed dialog leaves no usable token', () => {
  const { manager } = makeConsent();
  assert.equal(manager.begin('req-1', 7).ok, true);
  // The dialog throws; main cancels the pending request and returns no token.
  assert.equal(manager.cancel('req-1').ok, true);
  const result = manager.consume('ffffffffffffffff', context());
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(result).includes('page alpha'), false);
});

// ── 13. محتوای متفاوت با محتوای تأییدشده ─────────────────────
test('content different from the approved disclosure is never accepted', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context({
    page: { text: 'approved content', url: 'https://site.test/a' },
  }));
  const attempt = manager.consume(token, context({
    page: { text: 'attacker content', url: 'https://site.test/a' },
  }));
  assert.equal(attempt.ok, false);
  assert.equal(JSON.stringify(attempt).includes('attacker content'), false);
  assert.equal(JSON.stringify(attempt).includes('approved content'), false);
});

// ── 14. درخواست معتبر و موفق ─────────────────────────────────
test('a valid consent is accepted and returns the approved page', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  const result = manager.consume(token, context());
  assert.equal(result.ok, true);
  assert.deepEqual(result.page, { text: 'page alpha', url: 'https://site.test/a' });
});

// ── 15. بستن پنجره / پاکسازی کامل ────────────────────────────
test('closing the window clears every consent and pending request', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  manager.begin('req-2', 8);
  assert.equal(manager.clear().ok, true);
  assert.equal(manager.consume(token, context()).ok, false);
  assert.equal(manager.approve('req-2', context({ requestId: 'req-2', tabId: 8 }), 8).ok, false);
});

// ── 16. بستن پیامها و حالت ───────────────────────────────────
test('messages, mode and request id are bound to the consent', () => {
  const { manager } = makeConsent();
  const token = grant(manager, context());
  assert.equal(manager.consume(token, context({
    messages: [{ role: 'user', content: 'different question' }],
  })).ok, false);
  const second = grant(manager, context({ requestId: 'req-2' }));
  assert.equal(manager.consume(second, context({ mode: 'summarize-short' })).ok, false);
  const third = grant(manager, context({ requestId: 'req-3' }));
  assert.equal(manager.consume(third, context({ requestId: 'req-4' })).ok, false);
});

// ── 17. اثرانگشت بدون ابهام ──────────────────────────────────
test('the consent fingerprint cannot be confused by separator injection', () => {
  const { manager } = makeConsent();
  const first = manager.digest(context({
    page: { text: 'X\nhttps://a.test', url: 'https://b.test' },
  }));
  const second = manager.digest(context({
    page: { text: 'X', url: 'https://a.test\nhttps://b.test' },
  }));
  assert.notEqual(first, second);
});

// ── AIManager: استفاده از محتوای تأییدشده، نه ادعای Renderer ──
function mockElectron() {
  return {
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptToString: value => 'enc:' + Buffer.from(value, 'utf8').toString('base64'),
      decryptString: value => Buffer.from(String(value).slice(4), 'base64').toString('utf8'),
    },
  };
}

function makeManager(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astarix-consent-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = new AIStorage({ electron: mockElectron(), userDataDir: dir });
  const manager = new AIManager({
    storage,
    dns: { lookup: async () => [{ address: '93.184.216.34', family: 4 }] },
  });
  return { manager, dir };
}

async function configure(manager) {
  await manager.configure({
    enabled: true,
    endpoint: 'https://api.example.test/v1',
    model: 'm1',
  });
}

test('AIManager sends approved page content instead of renderer-supplied text', async (t) => {
  const { manager } = makeManager(t);
  await configure(manager);
  let messages = null;
  manager.provider.chat = async (request) => {
    messages = request.messages;
    return { text: 'reply', truncated: false };
  };
  const payload = {
    requestId: 'req-approved', mode: 'ask',
    messages: [{ role: 'user', content: 'summarize' }],
    pageContext: { consent: true, text: 'attacker content', url: 'https://site.test/a' },
  };
  const approved = manager.issueConsent({
    requestId: payload.requestId, mode: payload.mode, messages: payload.messages,
    page: { text: 'approved content', url: 'https://site.test/a' },
    providerId: manager.config.providerId, model: manager.config.model, tabId: 7,
  });
  const result = await manager.chat(
    Object.assign({}, payload, { consentToken: approved.token }),
    {},
    { page: { text: 'approved content', url: 'https://site.test/a' }, tabId: 7 },
  );
  assert.equal(result.ok, true);
  assert.ok(messages);
  assert.equal(messages.some(m => m.content.includes('approved content')), true);
  assert.equal(messages.some(m => m.content.includes('attacker content')), false);
});

test('AIManager refuses a consent issued for a different provider', async (t) => {
  const { manager } = makeManager(t);
  await configure(manager);
  manager.provider.chat = async () => ({ text: 'reply', truncated: false });
  const payload = {
    requestId: 'req-provider', mode: 'ask',
    messages: [{ role: 'user', content: 'summarize' }],
    pageContext: { consent: true, text: 'approved content', url: 'https://site.test/a' },
  };
  const approved = manager.issueConsent({
    requestId: payload.requestId, mode: payload.mode, messages: payload.messages,
    page: { text: 'approved content', url: 'https://site.test/a' },
    providerId: 'different-adapter', model: manager.config.model, tabId: 7,
  });
  const result = await manager.chat(
    Object.assign({}, payload, { consentToken: approved.token }),
    {},
    { page: { text: 'approved content', url: 'https://site.test/a' }, tabId: 7 },
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /consent|match/i);
});

test('main exposes only ai-consent-request and validates its sender', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(source, /ipcMain\.handle\('ai-consent-request'/);
  assert.equal(source.includes("ipcMain.handle('ai-consent'"), false);
  const start = source.indexOf("ipcMain.handle('ai-consent-request'");
  const end = source.indexOf("ipcMain.handle('ai-clear-history'", start);
  const handler = source.slice(start, end);
  assert.match(handler, /isTrustedSender\(event\)/);
  assert.match(handler, /dialog\.showMessageBox\(mainWindow/);
  assert.match(handler, /response !== 0/);
  assert.match(handler, /aiManager\.approveConsent/);
  assert.equal(handler.includes('payload.text'), false);
});

test('main uses the AI validation module inside the consent handler', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(source, /require\('\.\/lib\/ai\/ai-validation'\)/);
  const start = source.indexOf("ipcMain.handle('ai-consent-request'");
  const end = source.indexOf("ipcMain.handle('ai-clear-history'", start);
  const handler = source.slice(start, end);
  assert.match(handler, /aiValidation\.validateChatPayload/);
  assert.match(handler, /aiValidation\.stripSensitiveUrl/);
  assert.equal(handler.includes('validation.validateChatPayload'), false);
  assert.match(handler, /pageContext:\s*\{\s*consent:\s*true,\s*text:\s*'',\s*url:\s*''\s*\}/);
  const aiValidation = require('../lib/ai/ai-validation');
  assert.equal(typeof aiValidation.validateChatPayload, 'function');
  assert.equal(typeof aiValidation.stripSensitiveUrl, 'function');
  const base = { requestId: 'req-valid', mode: 'ask', messages: [{ role: 'user', content: 'hi' }] };
  assert.equal(aiValidation.validateChatPayload(Object.assign({}, base, {
    pageContext: { consent: true },
  })).ok, false);
  assert.equal(aiValidation.validateChatPayload(Object.assign({}, base, {
    pageContext: { consent: true, text: '', url: '' },
  })).ok, true);
});

test('the production obfuscation step covers the consent module', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'obfuscate.js'), 'utf8');
  assert.match(source, /obfuscateFile\(path\.join\(staging, 'lib', 'ai', 'consent-manager\.js'\)\)/);
});

test('preload never exposes an approval API or page text through chat', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  assert.match(source, /aiConsentRequest:/);
  assert.equal(source.includes('aiConsent:'), false);
  const start = source.indexOf('function capAiChat');
  const end = source.indexOf('contextBridge.exposeInMainWorld');
  assert.equal(source.slice(start, end).includes('pageContext.text'), false);
});

test('a valid main-process consent keeps streaming compatibility', async (t) => {
  const { manager } = makeManager(t);
  await configure(manager);
  let seen = '';
  manager.provider.chat = async (request) => {
    request.onChunk('hello ');
    request.onChunk('world');
    return { text: 'hello world', truncated: false };
  };
  const payload = {
    requestId: 'req-stream', mode: 'ask',
    messages: [{ role: 'user', content: 'summarize' }],
    pageContext: { consent: true, text: 'approved content', url: 'https://site.test/a' },
  };
  const approved = manager.issueConsent({
    requestId: payload.requestId, mode: payload.mode, messages: payload.messages,
    page: { text: 'approved content', url: 'https://site.test/a' },
    providerId: manager.config.providerId, model: manager.config.model, tabId: 7,
  });
  const chunks = [];
  const result = await manager.chat(
    Object.assign({}, payload, { consentToken: approved.token }),
    { onChunk: chunk => chunks.push(chunk.text) },
    { page: { text: 'approved content', url: 'https://site.test/a' }, tabId: 7 },
  );
  assert.equal(result.ok, true);
  assert.equal(chunks.join(''), 'hello world');
  assert.equal(seen, '');
});
