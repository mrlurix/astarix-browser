'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const validation = require('../lib/ai/ai-validation');
const registry = require('../lib/ai/provider-registry');
const { AIStorage } = require('../lib/ai/ai-storage');
const { AIManager } = require('../lib/ai/ai-manager');
const { ConnectionTester, RESULTS } = require('../lib/ai/connection-tester');
const { ProviderHttpError } = require('../lib/ai/openai-compatible-provider');

const behaviors = new Map();

registry.register({
  protocol: 'custom-adapter',
  create: () => ({
    id: 'test-adapter',
    label: 'Test Adapter',
    capabilities: { streaming: true, temperature: false, maxTokens: false, translation: false, models: true },
    buildMessages(messages) { return [{ role: 'system', content: 'rules' }].concat(messages); },
    async chat(request) {
      const behavior = behaviors.get('chat');
      if (behavior) return behavior(request);
      return { text: 'adapter reply', truncated: false };
    },
    async testConnection(request) {
      const behavior = behaviors.get('test');
      if (behavior) return behavior(request);
      return { ok: true, latencyMs: 7 };
    },
  }),
});

function mockElectron(available = true) {
  return {
    safeStorage: {
      isEncryptionAvailable: () => available,
      encryptToString: value => 'enc:' + Buffer.from(value, 'utf8').toString('base64'),
      decryptString: value => Buffer.from(String(value).slice(4), 'base64').toString('utf8'),
    },
  };
}

function makeManager(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astarix-providers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = new AIStorage({ electron: mockElectron(options.secure !== false), userDataDir: dir });
  const manager = new AIManager({
    storage,
    dns: { lookup: async () => [{ address: options.resolved || '93.184.216.34', family: 4 }] },
  });
  return { storage, manager, dir };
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

function definition(overrides = {}) {
  return Object.assign({
    name: 'Second provider',
    description: 'A custom endpoint',
    protocol: 'openai-compatible',
    adapterId: 'openai-compatible',
    endpoint: 'https://second.example.test/v1',
    model: 'model-two',
    modelName: 'Model Two',
    models: [{ id: 'model-two', name: 'Model Two' }],
    enabled: true,
  }, overrides);
}

test('a custom adapter is registered without changing the built-in catalog', () => {
  const protocols = registry.listProtocols();
  assert.equal(protocols.length, 2);
  assert.equal(protocols[0].id, 'openai-compatible');
  assert.equal(protocols[1].id, 'custom-adapter');
  assert.equal(protocols[1].supported, true);
  assert.equal(registry.hasAdapter('test-adapter'), true);
  assert.equal(registry.listPresets().length >= 2, true);
  assert.equal(JSON.stringify(registry.listPresets()).includes('apiKey'), false);
});

test('page consent requires a fresh main-process token', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  let sent = false;
  manager.provider.chat = async () => { sent = true; return { text: 'ok', truncated: false }; };
  const payload = {
    requestId: 'req-consent', mode: 'ask', messages: [{ role: 'user', content: 'hi' }],
    pageContext: { consent: true, text: 'page text' },
  };
  const denied = await manager.chat(payload, {});
  assert.equal(denied.ok, false);
  assert.equal(sent, false);
  const token = consentFor(manager, payload, payload.pageContext).token;
  const allowed = await manager.chat(Object.assign({}, payload, { consentToken: token }), {});
  assert.equal(allowed.ok, true);
  assert.equal(sent, true);
  const replay = await manager.chat(Object.assign({}, payload, { consentToken: token }), {});
  assert.equal(replay.ok, false);
  const other = consentFor(manager, payload, payload.pageContext).token;
  const swapped = await manager.chat(Object.assign({}, payload, {
    pageContext: { consent: true, text: 'different page' }, consentToken: other,
  }), {});
  assert.equal(swapped.ok, false);
  assert.notEqual(
    manager.consentDigest({ page: { text: 'X\nhttp://a', url: 'http://b\nhttp://c' } }),
    manager.consentDigest({ page: { text: 'X\nhttp://a\nhttp://b', url: 'http://c' } }),
  );
});

test('IPv6 transition forms cannot bypass the private-address filter', () => {
  for (const address of ['::ffff:a9fe:a9fe', '::ffff:7f00:1', '::ffff:a00:1', '2002:a9fe:a9fe::', '64:ff9b::a9fe:a9fe', '::5efe:a9fe:a9fe', '2001:db8::5efe:7f00:1', '::ffff:0:a9fe:a9fe']) {
    assert.equal(validation.isBlockedIp(address), true, address);
    assert.equal(validation.assertResolvedAddress([{ address, family: 6 }], false).ok, false, address);
  }
  assert.equal(validation.validateEndpoint('https://[::ffff:a9fe:a9fe]/v1').ok, false);
  assert.equal(validation.validateEndpoint('https://[::ffff:7f00:1]/v1', { allowLocal: true }).ok, true);
  assert.equal(validation.isBlockedIp('2606:4700:4700::1111'), false);
  assert.equal(validation.isLoopbackIp('::ffff:7f00:1'), true);
});

test('provider definitions are validated, including custom headers', () => {
  const clean = validation.validateProviderDefinition(definition({ id: 'primary', customHeaders: [{ name: 'X-Tenant', value: 'team-1' }] }));
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.value.customHeaders, [{ name: 'X-Tenant', value: 'team-1' }]);
  for (const name of ['authorization', 'host', 'cookie', 'content-length', 'connection']) {
    assert.equal(validation.validateProviderDefinition(definition({
      id: 'primary', customHeaders: [{ name, value: 'bypass' }],
    })).ok, false);
  }
  assert.equal(validation.validateProviderDefinition(definition({ id: 'primary', protocol: 'unknown-protocol' })).ok, false);
  assert.equal(validation.validateProviderDefinition(definition({ id: 'primary', endpoint: 'http://192.168.1.4/v1' })).ok, false);
});

test('providers can be added, edited, duplicated, defaulted, activated and removed', (t) => {
  const { manager } = makeManager(t);
  const first = manager.addProvider(definition());
  const second = manager.addProvider(definition({ name: 'Third provider', endpoint: 'https://third.example.test/v1', model: 'model-three' }));
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  const catalog = manager.listProviders();
  assert.equal(catalog.definitions.length, 3);
  assert.equal(manager.updateProvider(first.value.id, { name: 'Renamed provider' }).ok, true);
  assert.equal(manager.listProviders().definitions.find(item => item.id === first.value.id).name, 'Renamed provider');
  const copy = manager.duplicateProvider(second.value.id);
  assert.equal(copy.ok, true);
  assert.equal(copy.value.id !== second.value.id, true);
  assert.equal(manager.setDefaultProvider(second.value.id).ok, true);
  assert.equal(manager.listProviders().defaultId, second.value.id);
  assert.equal(manager.activateProvider(first.value.id).ok, true);
  assert.equal(manager.getPublicState().providerDefId, first.value.id);
  assert.equal(manager.removeProvider(copy.value.id).ok, true);
  assert.equal(manager.listProviders().definitions.length, 3);
});

test('each provider keeps an isolated encrypted key that never reaches public state', (t) => {
  const { manager, storage } = makeManager(t);
  const extra = manager.addProvider(definition()).value;
  assert.equal(manager.setProviderKey(manager.providers.activeId(), 'sk-primary-secret-123', 'os').ok, true);
  assert.equal(manager.setProviderKey(extra.id, 'sk-extra-secret-456', 'os').ok, true);
  assert.equal(manager.credentials.get(manager.providers.activeId()), 'sk-primary-secret-123');
  assert.equal(manager.credentials.get(extra.id), 'sk-extra-secret-456');
  const publicState = JSON.stringify(manager.listProviders());
  assert.equal(publicState.includes('sk-primary-secret-123'), false);
  assert.equal(publicState.includes('sk-extra-secret-456'), false);
  assert.equal(fs.readFileSync(storage.keyPath(extra.id), 'utf8').includes('sk-extra-secret-456'), false);
  assert.equal(manager.clearProviderKey(extra.id).ok, true);
  assert.equal(manager.credentials.get(extra.id), '');
  assert.equal(manager.credentials.get(manager.providers.activeId()), 'sk-primary-secret-123');
});

test('settings and keys survive a restart with a new manager instance', (t) => {
  const { manager, storage } = makeManager(t);
  const extra = manager.addProvider(definition({ endpoint: 'https://persist.example.test/v1' })).value;
  manager.setProviderKey(extra.id, 'sk-persist-secret-789', 'os');
  manager.selectModel(extra.id, 'model-two');
  const restarted = new AIManager({ storage, dns: { lookup: async () => [{ address: '93.184.216.34', family: 4 }] } });
  assert.equal(restarted.providers.get(extra.id).endpoint, 'https://persist.example.test/v1');
  assert.equal(restarted.credentials.get(extra.id), 'sk-persist-secret-789');
  assert.equal(restarted.listProviders().definitions.length, 2);
});

test('models can be added by hand, selected, removed and parsed from an API list', (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({ models: [] })).value;
  assert.equal(manager.addModel(extra.id, { id: 'manual-1', name: 'Manual One' }).ok, true);
  assert.equal(manager.addModel(extra.id, { id: 'manual-2', name: 'Manual Two' }).ok, true);
  assert.equal(manager.selectModel(extra.id, 'manual-1').ok, true);
  assert.equal(manager.providers.get(extra.id).model, 'manual-1');
  const parsed = manager.models.parseApi({ data: [{ id: 'api-1' }, { id: 'api-2', name: 'API Two' }] });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.models.length, 2);
  assert.equal(parsed.models[0].name, 'api-1');
  assert.equal(manager.removeModel(extra.id, 'manual-2').ok, true);
});

test('connection results classify the required failure modes', () => {
  const tester = new ConnectionTester({ validation });
  assert.deepEqual(tester.success(9).code, 'success');
  assert.equal(tester.classify(new ProviderHttpError(401)).code, 'auth-failed');
  assert.equal(tester.classify(new ProviderHttpError(403)).code, 'auth-failed');
  assert.equal(tester.classify(new ProviderHttpError(404)).code, 'model-not-found');
  assert.equal(tester.classify(new ProviderHttpError(429)).code, 'rate-limited');
  assert.equal(tester.classify(new ProviderHttpError(400)).code, 'invalid-endpoint');
  assert.equal(tester.classify(new ProviderHttpError(500)).code, 'server-error');
  assert.equal(tester.classify(new Error('ENOTFOUND host')).code, 'network-error');
  assert.equal(tester.classify(new Error('Unsupported protocol')).code, 'unsupported-protocol');
  assert.equal(tester.classify(new Error('Invalid response'), {}).code, 'invalid-response');
  const started = Date.now() - 40000;
  assert.equal(tester.classify(new Error('aborted'), { started, timeoutMs: 30000, signal: { aborted: true } }).code, 'timeout');
  assert.equal(Object.keys(RESULTS).length, 11);
  assert.equal(tester.classify(new ProviderHttpError(408)).code, 'timeout');
  assert.equal(tester.classify(new ProviderHttpError(503)).code, 'server-error');
  assert.equal(tester.classify(new Error('unable to verify the first certificate')).code, 'tls-error');
  assert.equal(tester.isRetryable('server-error'), true);
  assert.equal(tester.isRetryable('auth-failed'), false);
});

test('connection test targets a chosen provider without switching the active one', async (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({
    protocol: 'custom-adapter', adapterId: 'test-adapter',
  })).value;
  behaviors.set('test', async () => ({ ok: true, latencyMs: 11 }));
  t.after(() => behaviors.delete('test'));
  const activeBefore = manager.providers.activeId();
  const result = await manager.testProvider(extra.id);
  assert.equal(result.ok, true);
  assert.equal(result.code, 'success');
  assert.equal(result.latencyMs, 11);
  assert.equal(manager.providers.activeId(), activeBefore);
  assert.equal(manager.providers.get(extra.id).lastTest.code, 'success');
  const state = JSON.stringify(manager.getPublicState());
  assert.equal(state.includes('sk-'), false);
});

test('a failed test reports authentication failure and records the code', async (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({
    protocol: 'custom-adapter', adapterId: 'test-adapter',
  })).value;
  behaviors.set('test', async () => { throw new ProviderHttpError(401, 'sk-secret-from-provider'); });
  t.after(() => behaviors.delete('test'));
  const result = await manager.testProvider(extra.id);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'auth-failed');
  assert.equal(JSON.stringify(result).includes('sk-secret-from-provider'), false);
  assert.equal(manager.providers.get(extra.id).lastTest.code, 'auth-failed');
});

test('switching provider mid-conversation keeps other settings and uses the selected adapter', async (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({
    protocol: 'custom-adapter', adapterId: 'test-adapter',
  })).value;
  manager.setProviderKey(extra.id, 'sk-switch-secret-123', 'os');
  const firstState = manager.getPublicState();
  await manager.activateProvider(extra.id);
  const switched = manager.getPublicState();
  assert.equal(switched.providerDefId, extra.id);
  assert.equal(switched.providerId, 'test-adapter');
  assert.equal(switched.hasKey, true);
  assert.equal(firstState.endpoint, 'https://api.openai.com/v1');
  const result = await manager.chat({
    requestId: 'req-switch', mode: 'ask', messages: [{ role: 'user', content: 'hello' }],
  }, {});
  assert.equal(result.ok, true);
  const other = manager.providers.get(firstState.providerDefId);
  assert.equal(other.name, 'OpenAI-compatible');
  assert.equal(manager.credentials.get(extra.id), 'sk-switch-secret-123');
});

test('non-streaming providers receive a single complete response', async (t) => {
  const { manager } = makeManager(t);
  await manager.configure({ enabled: true, endpoint: 'https://api.example.test/v1', model: 'm' });
  manager.providers.update(manager.providers.activeId(), { streaming: false });
  manager.sync();
  let body = null;
  manager.provider.chat = async (request) => {
    body = JSON.parse(request.bodyForTest || '{}');
    const provider = new (require('../lib/ai/openai-compatible-provider').OpenAICompatibleProvider)();
    const response = {
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: 'whole answer' } }] }),
    };
    return provider.chat.call(provider, Object.assign({}, request, {
      fetchImpl: async (url, init) => { body = JSON.parse(init.body); return response; },
    }));
  };
  const chunks = [];
  const result = await manager.chat({
    requestId: 'req-single', mode: 'ask', messages: [{ role: 'user', content: 'hi' }],
  }, { onChunk: event => chunks.push(event.text) });
  assert.equal(result.ok, true);
  assert.deepEqual(chunks, ['whole answer']);
  assert.equal(body.stream, false);
});

test('unsupported protocols are rejected before any request', async (t) => {
  const { manager } = makeManager(t);
  const result = await manager.addProvider(definition({
    protocol: 'custom-adapter', adapterId: 'not-registered',
  }));
  assert.equal(result.ok, false);
  assert.match(result.error, /Unsupported protocol/);
});

test('copying provider settings redacts header values and never includes a key', (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({
    customHeaders: [{ name: 'X-API-Key', value: 'sk-header-secret-321' }],
  })).value;
  manager.setProviderKey(extra.id, 'sk-stored-secret-654', 'os');
  const copied = manager.copyProviderConfig(extra.id);
  assert.equal(copied.ok, true);
  assert.equal(copied.text.includes('sk-header-secret-321'), false);
  assert.equal(copied.text.includes('sk-stored-secret-654'), false);
  assert.equal(copied.text.includes('[REDACTED]'), true);
});

test('a partial provider update preserves untouched fields', (t) => {
  const { manager } = makeManager(t);
  const before = manager.providers.getActive();
  const result = manager.updateProvider(before.id, {
    capabilities: Object.assign({}, before.capabilities, { translation: false }),
  });
  assert.equal(result.ok, true);
  const after = manager.providers.getActive();
  assert.equal(after.name, before.name);
  assert.equal(after.endpoint, before.endpoint);
  assert.equal(after.capabilities.translation, false);
});

test('a provider without model discovery keeps manual entry available', async (t) => {
  const { manager } = makeManager(t);
  const extra = manager.addProvider(definition({
    capabilities: { streaming: true, temperature: true, maxTokens: true, translation: true, models: false },
  })).value;
  const result = await manager.refreshModels(extra.id);
  assert.equal(result.ok, false);
  assert.match(result.error, /does not support model discovery/);
  assert.equal(manager.addModel(extra.id, { id: 'manual-only', name: 'Manual Only' }).ok, true);
});

test('provider documents reject duplicate and invalid identifiers', () => {
  const one = validation.validateProviderDefinition(definition({ id: 'primary' })).value;
  const duplicate = validation.validateProvidersDocument({
    version: 1, activeId: 'primary', defaultId: 'primary', providers: [one, one],
  });
  assert.equal(duplicate.ok, false);
  const badId = validation.validateProvidersDocument({
    version: 1, activeId: 'primary', defaultId: 'primary',
    providers: [Object.assign({}, one, { id: '../../etc/passwd' })],
  });
  assert.equal(badId.ok, false);
});
