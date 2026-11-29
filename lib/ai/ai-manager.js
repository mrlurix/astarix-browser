'use strict';

const dnsPromises = require('dns').promises;
const crypto = require('crypto');
const validation = require('./ai-validation');
const registry = require('./provider-registry');
const { createPinnedFetch } = require('./pinned-fetch');
const { AIStorage } = require('./ai-storage');
const { CredentialManager } = require('./credential-manager');
const { ProviderConfigManager } = require('./provider-config-manager');
const { ModelRegistry } = require('./model-registry');
const { ConnectionTester, RESULTS } = require('./connection-tester');

// Coordinates provider definitions, credentials, routing, request dispatch,
// cancellation and public status. The renderer only ever receives the public
// status object and never a key, adapter instance or filesystem path.
class AIManager {
  constructor(options = {}) {
    this.storage = options.storage || new AIStorage();
    this.registry = options.registry || registry;
    this.validation = options.validation || validation;
    this.dns = options.dns || dnsPromises;
    this.credentials = options.credentials || new CredentialManager({ storage: this.storage, validation: this.validation });
    this.providers = options.providerManager || new ProviderConfigManager({
      storage: this.storage, validation: this.validation, registry: this.registry,
    });
    this.models = options.modelRegistry || new ModelRegistry({ validation: this.validation });
    this.tester = options.connectionTester || new ConnectionTester({ validation: this.validation });
    this.controllers = new Map();
    this.consents = new Map();
    this.sync();
  }

  sync() {
    const definition = this.providers.getActive();
    this.config = this.activeConfig(definition);
    this.provider = this.registry.get(definition.adapterId) || this.registry.get('openai-compatible');
  }

  activeConfig(definition = this.providers.getActive()) {
    return {
      enabled: definition.enabled,
      providerId: definition.adapterId,
      displayName: definition.name,
      endpoint: definition.endpoint,
      allowLocal: definition.allowLocal,
      model: definition.model,
      modelName: definition.modelName,
      temperature: definition.temperature,
      maxTokens: definition.maxTokens,
      timeoutMs: definition.timeoutMs,
      customHeaders: definition.customHeaders,
      organizationId: definition.organizationId,
      apiVersion: definition.apiVersion,
      streaming: definition.streaming,
      capabilities: definition.capabilities,
    };
  }

  publicDefinition(definition) {
    return Object.assign({}, JSON.parse(JSON.stringify(definition)), {
      hasKey: this.credentials.has(definition.id),
      keyMode: this.credentials.mode(definition.id),
    });
  }

  listProviders() {
    return {
      providers: this.registry.list(),
      protocols: this.registry.listProtocols(),
      presets: this.registry.listPresets(),
      definitions: this.providers.list().map(definition => this.publicDefinition(definition)),
      activeId: this.providers.activeId(),
      defaultId: this.providers.defaultId(),
      secureStorage: this.storage.secureAvailable(),
      modes: ['ask', 'summarize-short', 'summarize-detailed', 'explain', 'ask-page', 'translate', 'rewrite', 'search-help'],
    };
  }

  getPublicState() {
    const definition = this.providers.getActive();
    const c = this.config;
    return {
      enabled: c.enabled,
      providerId: c.providerId,
      providerDefId: definition.id,
      protocol: definition.protocol,
      displayName: c.displayName,
      endpoint: c.endpoint,
      model: c.model,
      modelName: c.modelName,
      models: this.models.list(definition),
      temperature: c.temperature,
      maxTokens: c.maxTokens,
      timeoutMs: c.timeoutMs,
      allowLocal: c.allowLocal,
      streaming: c.streaming,
      hasKey: this.credentials.has(definition.id),
      storageMode: this.credentials.mode(definition.id),
      secureStorage: this.storage.secureAvailable(),
      capabilities: Object.assign({}, definition.capabilities),
      lastTest: definition.lastTest,
    };
  }

  // Preserves the single-provider IPC used by earlier clients while writing
  // through to the active definition in the multi-provider store.
  configure(raw) {
    const result = this.validation.validateConfig(raw);
    if (!result.ok) return { ok: false, error: result.error };
    const c = result.value;
    const patch = {
      enabled: c.enabled,
      name: c.displayName,
      adapterId: this.registry.has(c.providerId) ? c.providerId : 'openai-compatible',
      protocol: 'openai-compatible',
      endpoint: c.endpoint,
      allowLocal: c.allowLocal,
      model: c.model,
      modelName: c.model,
      temperature: c.temperature,
      maxTokens: c.maxTokens,
      timeoutMs: c.timeoutMs,
    };
    const saved = this.providers.update(this.providers.activeId(), patch);
    if (!saved.ok) return saved;
    this.sync();
    return { ok: true, state: this.getPublicState() };
  }

  setKey(key, decision) {
    const saved = this.credentials.set(this.providers.activeId(), key, decision);
    if (!saved.ok) return saved;
    return { ok: true, state: this.getPublicState() };
  }

  clearKey() {
    this.credentials.clear(this.providers.activeId());
    return { ok: true, state: this.getPublicState() };
  }

  async prepare(definition) {
    if (!definition.enabled) return { ok: false, error: 'AI is disabled' };
    const checked = this.validation.validateEndpoint(definition.endpoint, { allowLocal: definition.allowLocal });
    if (!checked.ok) return { ok: false, error: checked.error };
    if (definition.protocol === 'custom-adapter' && !this.registry.hasAdapter(definition.adapterId)) {
      return { ok: false, error: 'Unsupported protocol' };
    }
    const adapter = this.registry.get(definition.adapterId);
    if (!adapter) return { ok: false, error: 'Provider is unavailable' };
    try {
      const addresses = await this.dns.lookup(checked.value.host, { all: true });
      const resolved = this.validation.assertResolvedAddress(addresses, definition.allowLocal);
      if (!resolved.ok) return { ok: false, error: resolved.error };
    } catch (_) {
      return { ok: false, error: 'Endpoint could not be resolved' };
    }
    return { ok: true, url: checked.value.value, host: checked.value.host, adapter };
  }

  pinnedFetch(host, allowLocal) {
    return createPinnedFetch({
      host,
      dns: this.dns,
      validation: this.validation,
      allowLocal: allowLocal === true,
    });
  }

  withController(requestId, timeoutMs) {
    const controller = new AbortController();
    this.controllers.set(requestId, controller);
    const timer = setTimeout(() => controller.abort(), timeoutMs || this.config.timeoutMs);
    if (timer.unref) timer.unref();
    return { controller, timer };
  }

  cleanup(requestId, timer) {
    clearTimeout(timer);
    this.controllers.delete(requestId);
  }

  // Legacy connection test: intentionally returns the same compact shape as
  // before, so existing integration checks keep working unchanged.
  async testConnection() {
    const ready = await this.prepare(this.providers.getActive());
    if (!ready.ok) return ready;
    const key = this.credentials.get(this.providers.activeId());
    const { controller, timer } = this.withController('connection-test', this.config.timeoutMs);
    try {
      const outcome = await this.provider.testConnection({
        config: this.config,
        key,
        signal: controller.signal,
        fetchImpl: this.pinnedFetch(ready.host, this.config.allowLocal),
        validateUrl: () => ready.url,
        redact: (text) => this.validation.redact(text, [key]),
      });
      return { ok: true, latencyMs: (outcome && outcome.latencyMs) || 0 };
    } catch (err) {
      return { ok: false, error: this.validation.redact(err && err.message ? err.message : 'Connection failed', [key]) };
    } finally {
      this.cleanup('connection-test', timer);
    }
  }

  // Rich test used by the settings UI. It never changes the active provider
  // or the conversation and returns a stable result code plus latency.
  async testProvider(id) {
    const definition = this.providers.get(id);
    if (!definition) return { ok: false, code: 'invalid-endpoint', message: 'Provider not found' };
    const ready = await this.prepare(definition);
    if (!ready.ok) {
      const code = /unsupported protocol/i.test(ready.error) ? 'unsupported-protocol'
        : /disabled/i.test(ready.error) ? 'invalid-endpoint' : 'network-error';
      const result = { ok: false, code, message: ready.error };
      this.providers.update(id, { lastTest: { code, latencyMs: 0, at: Date.now() } });
      return result;
    }
    const config = this.activeConfig(definition);
    const key = this.credentials.get(id);
    const started = Date.now();
    const { controller, timer } = this.withController('test-' + id, config.timeoutMs);
    let result;
    try {
      const outcome = await ready.adapter.testConnection({
        config,
        key,
        message: 'Reply with ok.',
        signal: controller.signal,
        fetchImpl: this.pinnedFetch(ready.host, config.allowLocal),
        validateUrl: () => ready.url,
        redact: (text) => this.validation.redact(text, [key]),
      });
      result = this.tester.success(outcome.latencyMs || (Date.now() - started));
    } catch (err) {
      result = this.tester.classify(err, { started, timeoutMs: config.timeoutMs, signal: controller.signal });
    } finally {
      this.cleanup('test-' + id, timer);
    }
    this.providers.update(id, {
      lastTest: { code: result.code, latencyMs: result.latencyMs || 0, at: Date.now() },
    });
    if (id === this.providers.activeId()) this.sync();
    return result;
  }

  async chat(payload, handlers = {}) {
    const definition = this.providers.getActive();
    const ready = await this.prepare(definition);
    if (!ready.ok) {
      handlers.onError && handlers.onError({ error: ready.error });
      return { ok: false, error: ready.error };
    }
    const checked = this.validation.validateChatPayload(payload);
    if (!checked.ok) {
      handlers.onError && handlers.onError({ error: checked.error });
      return { ok: false, error: checked.error };
    }
    const request = checked.value;
    if (request.pageContext && !this.consumeConsent(payload.consentToken, request.pageContext)) {
      const error = 'Page consent must be confirmed with a fresh disclosure token';
      handlers.onError && handlers.onError({ requestId: request.requestId, error });
      return { ok: false, error };
    }
    const key = this.credentials.get(definition.id);
    const { controller, timer } = this.withController(request.requestId, this.config.timeoutMs);
    let emitted = 0;
    const onChunk = (piece) => {
      if (typeof piece !== 'string' || !piece) return;
      const safe = piece.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
      if (!safe) return;
      emitted += safe.length;
      if (emitted > this.validation.LIMITS.MAX_OUTPUT_CHARS) return;
      handlers.onChunk && handlers.onChunk({ requestId: request.requestId, text: safe });
    };
    try {
      const messages = this.provider.buildMessages(request.messages, request.mode, request.pageContext, request.pageContext && request.pageContext.url);
      const result = await this.provider.chat({
        config: this.config,
        key,
        messages,
        signal: controller.signal,
        fetchImpl: this.pinnedFetch(ready.host, this.config.allowLocal),
        validateUrl: () => ready.url,
        redact: (text) => this.validation.redact(text, [key]),
        onChunk,
      });
      handlers.onDone && handlers.onDone({ requestId: request.requestId, truncated: !!result.truncated });
      return { ok: true, truncated: !!result.truncated };
    } catch (err) {
      const message = this.validation.redact(err && err.message ? err.message : 'Request failed', [key]);
      handlers.onError && handlers.onError({ requestId: request.requestId, error: message });
      return { ok: false, error: message };
    } finally {
      this.cleanup(request.requestId, timer);
    }
  }

  // A page-context disclosure is bound to a one-time token issued by the main
  // process after the user confirms the dialog. A renderer flag alone is not
  // enough to send page content.
  consentDigest(context = {}) {
    const text = String(context.text || '');
    const url = String(context.url || '');
    // Length-prefixed so a newline inside either field cannot make two
    // different disclosures produce the same digest.
    return crypto.createHash('sha256')
      .update(text.length + ':' + url.length + ':' + text + url)
      .digest('hex');
  }

  issueConsent(context = {}) {
    const now = Date.now();
    for (const [token, record] of this.consents) {
      if (now - record.at > 300000) this.consents.delete(token);
    }
    const token = crypto.randomBytes(24).toString('hex');
    this.consents.set(token, { at: now, digest: this.consentDigest(context) });
    return { token };
  }

  consumeConsent(token, context) {
    const key = String(token || '');
    const record = this.consents.get(key);
    if (!record || Date.now() - record.at > 300000) return false;
    this.consents.delete(key);
    return record.digest === this.consentDigest(context);
  }

  cancel(requestId) {
    const controller = this.controllers.get(String(requestId || ''));
    if (!controller) return false;
    controller.abort();
    return true;
  }

  cancelAll() {
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
  }

  // ── Provider management ────────────────────────────────────────
  addProvider(raw) {
    const saved = this.providers.add(raw);
    if (saved.ok && saved.value.id === this.providers.activeId()) this.sync();
    return saved;
  }

  updateProvider(id, patch) {
    const saved = this.providers.update(id, patch);
    if (saved.ok && id === this.providers.activeId()) this.sync();
    return saved;
  }

  removeProvider(id) {
    const saved = this.providers.remove(id);
    if (!saved.ok) return saved;
    this.credentials.clear(id);
    this.sync();
    return saved;
  }

  activateProvider(id) {
    const saved = this.providers.activate(id);
    if (saved.ok) this.sync();
    return saved;
  }

  setDefaultProvider(id) { return this.providers.setDefault(id); }

  duplicateProvider(id) { return this.providers.duplicate(id); }

  setProviderKey(id, key, decision) {
    const saved = this.credentials.set(id, key, decision);
    if (saved.ok && id === this.providers.activeId()) this.sync();
    return saved;
  }

  clearProviderKey(id) {
    this.credentials.clear(id);
    return { ok: true };
  }

  async refreshModels(id) {
    const definition = this.providers.get(id);
    if (!definition) return { ok: false, error: 'Provider not found' };
    if (definition.capabilities.models === false) return { ok: false, error: 'This provider does not support model discovery' };
    const ready = await this.prepare(Object.assign({}, definition, { enabled: true }));
    if (!ready.ok) return ready;
    const key = this.credentials.get(id);
    const { controller, timer } = this.withController('models-' + id, definition.timeoutMs);
    try {
      const outcome = await this.models.refresh(definition, this.pinnedFetch(ready.host, definition.allowLocal), key);
      if (!outcome.ok) return outcome;
      const saved = this.providers.update(id, { models: outcome.models });
      if (!saved.ok) return saved;
      if (id === this.providers.activeId()) this.sync();
      return { ok: true, models: this.models.list(this.providers.get(id)) };
    } catch (err) {
      return { ok: false, error: this.validation.redact(err && err.message ? err.message : 'Network error', [key]) };
    } finally {
      this.cleanup('models-' + id, timer);
    }
  }

  addModel(id, raw) {
    const definition = this.providers.get(id);
    if (!definition) return { ok: false, error: 'Provider not found' };
    const checked = this.models.add(definition, raw);
    if (!checked.ok) return checked;
    const saved = this.providers.update(id, { models: checked.models });
    if (saved.ok && id === this.providers.activeId()) this.sync();
    return saved.ok ? { ok: true, models: checked.models } : saved;
  }

  removeModel(id, modelId) {
    const definition = this.providers.get(id);
    if (!definition) return { ok: false, error: 'Provider not found' };
    const checked = this.models.remove(definition, modelId);
    if (!checked.ok) return checked;
    const saved = this.providers.update(id, checked.patch);
    if (saved.ok && id === this.providers.activeId()) this.sync();
    return saved.ok ? { ok: true, models: this.models.list(this.providers.get(id)) } : saved;
  }

  selectModel(id, modelId) {
    const definition = this.providers.get(id);
    if (!definition) return { ok: false, error: 'Provider not found' };
    const checked = this.models.select(definition, modelId);
    if (!checked.ok) return checked;
    const saved = this.providers.update(id, checked.patch);
    if (saved.ok && id === this.providers.activeId()) this.sync();
    return saved.ok ? { ok: true, state: this.getPublicState() } : saved;
  }

  copyProviderConfig(id) {
    const definition = this.providers.get(id);
    if (!definition) return { ok: false, error: 'Provider not found' };
    const safe = this.publicDefinition(definition);
    delete safe.hasKey;
    delete safe.keyMode;
    delete safe.lastTest;
    // Header values are user input and may contain a credential even though
    // the reserved auth headers are blocked. Never copy them out.
    safe.customHeaders = (safe.customHeaders || []).map(header => ({ name: header.name, value: '[REDACTED]' }));
    return { ok: true, text: JSON.stringify(safe, null, 2) };
  }

  connectionResultCodes() { return Object.assign({}, RESULTS); }
}

module.exports = { AIManager };
