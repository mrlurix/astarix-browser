'use strict';

const dnsPromises = require('dns').promises;
const validation = require('./ai-validation');
const registry = require('./provider-registry');
const { createPinnedFetch } = require('./pinned-fetch');

class AIManager {
  constructor(options = {}) {
    this.storage = options.storage;
    this.registry = options.registry || registry;
    this.validation = options.validation || validation;
    this.dns = options.dns || dnsPromises;
    this.controllers = new Map();
    if (!this.storage) throw new Error('AIStorage is required');
    const loaded = this.storage.loadConfig();
    this.config = loaded.config;
    this.provider = this.registry.get(this.config.providerId) || this.registry.get('openai-compatible');
  }

  listProviders() {
    return {
      providers: this.registry.list(),
      secureStorage: this.storage.secureAvailable(),
      modes: ['ask', 'summarize-short', 'summarize-detailed', 'explain', 'ask-page', 'translate', 'rewrite', 'search-help'],
    };
  }

  getPublicState() {
    const c = this.config;
    return {
      enabled: c.enabled,
      providerId: c.providerId,
      displayName: c.displayName,
      endpoint: c.endpoint,
      model: c.model,
      temperature: c.temperature,
      maxTokens: c.maxTokens,
      timeoutMs: c.timeoutMs,
      allowLocal: c.allowLocal,
      hasKey: !!this.storage.getKey(),
      storageMode: this.storage.storageMode(),
      secureStorage: this.storage.secureAvailable(),
      capabilities: this.provider ? Object.assign({}, this.provider.capabilities) : {},
    };
  }

  configure(raw) {
    const result = this.validation.validateConfig(raw);
    if (!result.ok) return { ok: false, error: result.error };
    const saved = this.storage.saveConfig(result.value);
    if (!saved.ok) return saved;
    this.config = saved.value;
    this.provider = this.registry.get(this.config.providerId) || this.registry.get('openai-compatible');
    return { ok: true, state: this.getPublicState() };
  }

  setKey(key, decision) {
    const checked = this.validation.validateKey(key);
    if (!checked.ok) return { ok: false, error: checked.error };
    if (!checked.value) {
      this.storage.clearKey();
      return { ok: true, state: this.getPublicState() };
    }
    const saved = this.storage.setKey(checked.value, decision === 'session' ? 'session' : 'os');
    if (saved.needsDecision) return { ok: false, needsDecision: true };
    if (!saved.ok) return { ok: false, error: saved.error || 'Could not store the key' };
    return { ok: true, state: this.getPublicState() };
  }

  clearKey() {
    this.storage.clearKey();
    return { ok: true, state: this.getPublicState() };
  }

  async ensureProvider() {
    if (!this.config.enabled) return { ok: false, error: 'AI is disabled' };
    const checked = this.validation.validateEndpoint(this.config.endpoint, { allowLocal: this.config.allowLocal });
    if (!checked.ok) return { ok: false, error: checked.error };
    if (!this.provider) return { ok: false, error: 'Provider is unavailable' };
    try {
      const addresses = await this.dns.lookup(checked.value.host, { all: true });
      const resolved = this.validation.assertResolvedAddress(addresses, this.config.allowLocal);
      if (!resolved.ok) return { ok: false, error: resolved.error };
    } catch (_) {
      return { ok: false, error: 'Endpoint could not be resolved' };
    }
    return { ok: true, url: checked.value.value, host: checked.value.host };
  }

  withController(requestId) {
    const controller = new AbortController();
    this.controllers.set(requestId, controller);
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    if (timer.unref) timer.unref();
    return { controller, timer };
  }

  cleanup(requestId, timer) {
    clearTimeout(timer);
    this.controllers.delete(requestId);
  }

  pinnedFetch(host) {
    return createPinnedFetch({
      host,
      dns: this.dns,
      validation: this.validation,
      allowLocal: this.config.allowLocal,
    });
  }

  async testConnection() {
    const ready = await this.ensureProvider();
    if (!ready.ok) return ready;
    const key = this.storage.getKey();
    const { controller, timer } = this.withController('connection-test');
    try {
      const result = await this.provider.testConnection({
        config: this.config,
        key,
        signal: controller.signal,
        fetchImpl: this.pinnedFetch(ready.host),
        validateUrl: () => ready.url,
        redact: (text) => this.validation.redact(text, [key]),
      });
      return { ok: true, latencyMs: result.latencyMs };
    } catch (err) {
      return { ok: false, error: this.validation.redact(err && err.message ? err.message : 'Connection failed', [key]) };
    } finally {
      this.cleanup('connection-test', timer);
    }
  }

  async chat(payload, handlers = {}) {
    const ready = await this.ensureProvider();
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
    const key = this.storage.getKey();
    const { controller, timer } = this.withController(request.requestId);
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
        fetchImpl: this.pinnedFetch(ready.host),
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
}

module.exports = { AIManager };
