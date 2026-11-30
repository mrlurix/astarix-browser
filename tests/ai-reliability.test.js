'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const validation = require('../lib/ai/ai-validation');
const { AIStorage } = require('../lib/ai/ai-storage');
const { AIManager } = require('../lib/ai/ai-manager');
const { ConnectionTester } = require('../lib/ai/connection-tester');
const { ProviderHttpError, completionUrl } = require('../lib/ai/openai-compatible-provider');
const { readSingle, readStream } = require('../lib/ai/streaming-handler');

function mockElectron() {
  return {
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptToString: value => 'enc:' + Buffer.from(value, 'utf8').toString('base64'),
      decryptString: value => Buffer.from(String(value).slice(4), 'base64').toString('utf8'),
    },
  };
}

function makeManager(t, resolved = '93.184.216.34') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astarix-reliability-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = new AIStorage({ electron: mockElectron(), userDataDir: dir });
  const manager = new AIManager({
    storage,
    dns: { lookup: async () => [{ address: resolved, family: 4 }] },
  });
  return { storage, manager };
}

function consentFor(manager, payload, page) {
  return manager.issueConsent({
    requestId: payload.requestId,
    mode: payload.mode,
    messages: payload.messages,
    page: { text: String((page && page.text) || ''), url: String((page && page.url) || '') },
    providerId: manager.config.providerId,
    model: manager.config.model,
  });
}

function serve(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  return new Promise(resolve => server.on('listening', () => resolve('http://127.0.0.1:' + server.address().port)));
}

function definition(overrides = {}) {
  return Object.assign({
    name: 'Local mock',
    description: 'Reliability test provider',
    protocol: 'openai-compatible',
    adapterId: 'openai-compatible',
    endpoint: 'https://api.example.test/v1',
    model: 'mock-model',
    modelName: 'Mock Model',
    models: [{ id: 'mock-model', name: 'Mock Model' }],
    enabled: true,
    allowLocal: true,
  }, overrides);
}

function localDefinition(base, overrides = {}) {
  return definition(Object.assign({ endpoint: base + '/v1' }, overrides));
}

const payload = {
  requestId: 'req-rel-1',
  mode: 'ask',
  messages: [{ role: 'user', content: 'hello' }],
};

test('a successful local mock completion is accepted by the connection test', async (t) => {
  const base = await serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });
  const { manager } = makeManager(t, '127.0.0.1');
  const provider = manager.addProvider(localDefinition(base)).value;
  const result = await manager.testProvider(provider.id);
  assert.equal(result.ok, true);
  assert.equal(result.code, 'success');
});

test('an empty 200 response is reported as invalid-response', async (t) => {
  const base = await serve(t, (_req, res) => { res.writeHead(200); res.end(''); });
  const { manager } = makeManager(t, '127.0.0.1');
  const provider = manager.addProvider(localDefinition(base)).value;
  const result = await manager.testProvider(provider.id);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid-response');
});

test('a non-JSON 200 response is reported as invalid-response', async (t) => {
  const base = await serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>not an API</body></html>');
  });
  const { manager } = makeManager(t, '127.0.0.1');
  const provider = manager.addProvider(localDefinition(base)).value;
  const result = await manager.testProvider(provider.id);
  assert.equal(result.code, 'invalid-response');
});

test('a JSON response without choices is reported as invalid-response', async (t) => {
  const base = await serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ unexpected: true }));
  });
  const { manager } = makeManager(t, '127.0.0.1');
  const provider = manager.addProvider(localDefinition(base)).value;
  const result = await manager.testProvider(provider.id);
  assert.equal(result.code, 'invalid-response');
});

test('a provider that ignores stream:false but returns SSE is accepted', async (t) => {
  const base = await serve(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
  });
  const { manager } = makeManager(t, '127.0.0.1');
  const provider = manager.addProvider(localDefinition(base)).value;
  const result = await manager.testProvider(provider.id);
  assert.equal(result.ok, true);
  assert.equal(result.code, 'success');
});

test('non-streaming chat rejects an invalid response instead of returning empty text', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm', allowLocal: false });
  manager.providers.update(manager.providers.activeId(), { streaming: false });
  manager.sync();
  const provider = new (require('../lib/ai/openai-compatible-provider').OpenAICompatibleProvider)();
  await assert.rejects(
    provider.chat({
      config: manager.config,
      key: '',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () => ({
        status: 200, ok: true,
        json: async () => { throw new Error('Unexpected token <'); },
        text: async () => '<html>not json</html>',
      }),
    }),
    /Invalid response/,
  );
});

test('TLS certificate errors are classified as tls-error', () => {
  const tester = new ConnectionTester({ validation });
  assert.equal(tester.classify(new Error('unable to verify the first certificate')).code, 'tls-error');
  assert.equal(tester.classify(new Error('ERR_TLS_CERT_ALTNAME_INVALID')).code, 'tls-error');
});

test('HTTP 408 is classified as timeout', () => {
  const tester = new ConnectionTester({ validation });
  assert.equal(tester.classify(new ProviderHttpError(408)).code, 'timeout');
});

test('HTTP 5xx is classified as server-error', () => {
  const tester = new ConnectionTester({ validation });
  assert.equal(tester.classify(new ProviderHttpError(503)).code, 'server-error');
});

test('server failures are retried once but authentication failures are not', async (t) => {
  let serverCalls = 0;
  let authCalls = 0;
  const base = await serve(t, (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/flaky')) {
      serverCalls += 1;
      if (serverCalls === 1) { res.writeHead(503); res.end('{"error":"busy"}'); return; }
      res.writeHead(200); res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
      return;
    }
    authCalls += 1;
    res.writeHead(401); res.end('{"error":"bad key"}');
  });
  const { manager } = makeManager(t, '127.0.0.1');
  const flaky = manager.addProvider(localDefinition(base + '/flaky', { name: 'Flaky' })).value;
  const auth = manager.addProvider(localDefinition(base + '/auth', { name: 'Auth' })).value;
  const recovered = await manager.testProvider(flaky.id);
  assert.equal(recovered.code, 'success');
  assert.equal(serverCalls, 2);
  const denied = await manager.testProvider(auth.id);
  assert.equal(denied.code, 'auth-failed');
  assert.equal(authCalls, 1);
});

test('a query string on the endpoint is preserved in the completion URL', () => {
  assert.equal(
    completionUrl('https://api.test/v1?tenant=acme'),
    'https://api.test/v1/chat/completions?tenant=acme',
  );
  assert.equal(
    completionUrl('https://api.test/v1/chat/completions/?tenant=acme'),
    'https://api.test/v1/chat/completions/?tenant=acme',
  );
});

test('a split multibyte character at the end of a stream is flushed correctly', async () => {
  const bytes = new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: '✓' } }] }) + '\n\n');
  const split = bytes.indexOf(0xe2) + 2;
  const chunks = [bytes.slice(0, split), bytes.slice(split)];
  const response = {
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
  };
  const result = await readStream(response, {});
  assert.equal(result.text, '✓');
});

test('a duplicate in-flight request id is rejected', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  let release;
  let calls = 0;
  manager.provider.chat = () => {
    calls += 1;
    return calls === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ text: 'second', truncated: false });
  };
  const first = manager.chat(Object.assign({}, payload, { requestId: 'req-duplicate' }), {});
  await new Promise(resolve => setTimeout(resolve, 20));
  const second = await manager.chat(Object.assign({}, payload, { requestId: 'req-duplicate' }), {});
  assert.equal(second.ok, false);
  assert.match(second.error, /already running/i);
  release({ text: 'first', truncated: false });
  await first;
});

test('controllers are released after completion and cancellation', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  manager.provider.chat = async () => ({ text: 'ok', truncated: false });
  await manager.chat(Object.assign({}, payload, { requestId: 'req-done' }), {});
  assert.equal(manager.controllers.size, 0);
  let release;
  manager.provider.chat = () => new Promise(resolve => { release = resolve; });
  const pending = manager.chat(Object.assign({}, payload, { requestId: 'req-cancel' }), {});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(manager.cancel('req-cancel'), true);
  release({ text: 'late', truncated: false });
  await pending;
  assert.equal(manager.controllers.size, 0);
});

test('a late provider result after cancellation does not emit a done event', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  let release;
  manager.provider.chat = () => new Promise(resolve => { release = resolve; });
  let done = 0;
  const pending = manager.chat(Object.assign({}, payload, { requestId: 'req-stale' }), {
    onDone: () => { done += 1; },
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  manager.cancel('req-stale');
  release({ text: 'stale', truncated: false });
  await pending;
  assert.equal(done, 0);
});

test('removing the active provider without a distinct default is refused', (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({ name: 'Second' })).value;
  manager.setDefaultProvider(extra.id);
  manager.activateProvider(extra.id);
  const result = manager.removeProvider(extra.id);
  assert.equal(result.ok, false);
  assert.match(result.error, /default/i);
});

test('removing the active provider uses the designated default as replacement', (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({ name: 'Second' })).value;
  manager.activateProvider(extra.id);
  const result = manager.removeProvider(extra.id);
  assert.equal(result.ok, true);
  assert.equal(manager.providers.activeId(), 'primary');
});

test('changing a model to an id outside the model list is refused', (t) => {
  const { manager } = makeManager(t);
  const result = manager.updateProvider(manager.providers.activeId(), { model: 'not-in-list' });
  assert.equal(result.ok, false);
  assert.match(result.error, /model/i);
});

test('replacing the model list keeps a valid selected model', (t) => {
  const { manager } = makeManager(t);
  const result = manager.updateProvider('primary', { models: [{ id: 'fresh-model', name: 'Fresh Model' }] });
  assert.equal(result.ok, true);
  assert.equal(manager.providers.get('primary').model, 'fresh-model');
  assert.equal(manager.providers.get('primary').modelName, 'Fresh Model');
});

test('the API key stays in main-process storage and never appears in public results', async (t) => {
  const { manager, storage } = makeManager(t);
  manager.setProviderKey('primary', 'sk-reliability-secret-123', 'os');
  assert.equal(manager.credentials.get('primary'), 'sk-reliability-secret-123');
  assert.equal(JSON.stringify(manager.listProviders()).includes('sk-reliability-secret-123'), false);
  assert.equal(fs.readFileSync(storage.keyPath(''), 'utf8').includes('sk-reliability-secret-123'), false);
  const result = await manager.chat(Object.assign({}, payload, { requestId: 'req-key' }), {});
  assert.equal(JSON.stringify(result).includes('sk-reliability-secret-123'), false);
});

test('SSRF protections and consent remain intact', async (t) => {
  assert.equal(validation.validateEndpoint('http://127.0.0.1:11434/v1').ok, false);
  assert.equal(validation.validateEndpoint('http://169.254.169.254/v1', { allowLocal: true }).ok, false);
  assert.equal(validation.assertResolvedAddress([{ address: '::ffff:169.254.169.254' }], true).ok, false);
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  manager.provider.chat = async () => ({ text: 'ok', truncated: false });
  const denied = await manager.chat(Object.assign({}, payload, {
    requestId: 'req-consent-1', pageContext: { consent: true, text: 'secret', url: 'https://page.test' },
  }), {});
  assert.equal(denied.ok, false);
  const page = { text: 'secret', url: 'https://page.test' };
  const approvedRequest = Object.assign({}, payload, {
    requestId: 'req-consent-2',
    pageContext: { consent: true, text: page.text, url: page.url },
  });
  const grant = consentFor(manager, approvedRequest, page);
  const accepted = await manager.chat(Object.assign({}, approvedRequest, { consentToken: grant.token }), {});
  assert.equal(accepted.ok, true);
  assert.equal(manager.consumeConsent(grant.token, {
    requestId: approvedRequest.requestId, mode: approvedRequest.mode, messages: approvedRequest.messages,
    page, providerId: manager.config.providerId, model: manager.config.model, tabId: 7,
  }), false);
});

test('a cancelled chat does not retry and forbidden custom headers are still rejected', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  let calls = 0;
  manager.provider.chat = () => { calls += 1; return Promise.reject(new Error('network-error')); };
  const result = await manager.chat(Object.assign({}, payload, { requestId: 'req-no-retry' }), {});
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
  const bad = manager.addProvider(definition({
    name: 'Bad header',
    customHeaders: [{ name: 'Authorization', value: 'Bearer sk-header-secret' }],
  }));
  assert.equal(bad.ok, false);
});
