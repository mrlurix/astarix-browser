'use strict';

const path = require('path');

// Owns the multi-provider document. Keys are deliberately absent: credentials
// live in CredentialManager, which writes encrypted slots in main-process
// storage. Every mutation is validated and persisted atomically.
class ProviderConfigManager {
  constructor(options = {}) {
    this.storage = options.storage;
    this.validation = options.validation;
    this.registry = options.registry;
    this.fs = options.fs || this.storage.fs;
    this.dir = options.dir || this.storage.dir;
    this.file = path.join(this.dir, 'providers.json');
    if (!this.storage || !this.validation || !this.registry) throw new Error('ProviderConfigManager needs its dependencies');
    this.state = this.load();
  }

  clone(value) { return JSON.parse(JSON.stringify(value)); }

  load() {
    try {
      const raw = JSON.parse(this.fs.readFileSync(this.file, 'utf8'));
      const checked = this.validation.validateProvidersDocument(raw);
      if (checked.ok) return checked.value;
    } catch (_) {}
    const migrated = this.migrate();
    this.write(migrated);
    return migrated;
  }

  migrate() {
    const legacy = this.storage.loadConfig();
    const c = legacy.config;
    const definition = {
      id: 'primary',
      name: c.displayName || 'OpenAI-compatible',
      description: 'Imported from the previous single-provider configuration.',
      protocol: 'openai-compatible',
      adapterId: 'openai-compatible',
      endpoint: c.endpoint,
      allowLocal: c.allowLocal,
      model: c.model,
      modelName: c.model,
      models: [{ id: c.model, name: c.model }],
      customHeaders: [],
      organizationId: '',
      apiVersion: '',
      streaming: true,
      capabilities: { streaming: true, temperature: true, maxTokens: true, translation: true, models: false },
      enabled: c.enabled,
      temperature: c.temperature,
      maxTokens: c.maxTokens,
      timeoutMs: c.timeoutMs,
      presetId: 'openai-compatible',
      lastTest: null,
    };
    const checked = this.validation.validateProviderDefinition(definition);
    const value = checked.ok ? checked.value : this.validation.validateProviderDefinition(Object.assign({}, definition, {
      endpoint: 'https://api.openai.com/v1', model: 'custom-model', modelName: 'Custom model',
      models: [{ id: 'custom-model', name: 'Custom model' }],
    })).value;
    return { version: 1, activeId: value.id, defaultId: value.id, providers: [value] };
  }

  write(state) {
    const checked = this.validation.validateProvidersDocument(state);
    if (!checked.ok) return checked;
    this.storage.ensureDir();
    const temp = this.file + '.tmp';
    this.fs.writeFileSync(temp, JSON.stringify(checked.value, null, 2), { mode: 0o600 });
    try { this.fs.chmodSync(temp, 0o600); } catch (_) {}
    this.fs.renameSync(temp, this.file);
    this.state = checked.value;
    return { ok: true };
  }

  persist() { return this.write(this.state); }

  list() { return this.clone(this.state.providers); }

  get(id) { return this.state.providers.find(item => item.id === String(id || '')) || null; }

  getActive() { return this.get(this.state.activeId); }

  getDefault() { return this.get(this.state.defaultId); }

  activeId() { return this.state.activeId; }

  defaultId() { return this.state.defaultId; }

  normalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Invalid provider' };
    const source = this.clone(raw);
    if (!source.id) {
      source.id = 'p-' + require('crypto').createHash('sha256')
        .update(Date.now() + ':' + Math.random()).digest('hex').slice(0, 10);
    }
    const checked = this.validation.validateProviderDefinition(source);
    if (!checked.ok) return checked;
    const definition = checked.value;
    if (definition.protocol === 'custom-adapter' && !this.registry.hasAdapter(definition.adapterId)) {
      return { ok: false, error: 'Unsupported protocol: no adapter is registered for this provider type' };
    }
    const adapter = this.registry.get(definition.adapterId);
    if (adapter) {
      definition.capabilities = Object.assign({}, adapter.capabilities, definition.capabilities);
    }
    return { ok: true, value: definition };
  }

  add(raw) {
    const checked = this.normalize(raw);
    if (!checked.ok) return checked;
    if (this.get(checked.value.id)) return { ok: false, error: 'Provider id already exists' };
    this.state.providers.push(checked.value);
    const saved = this.persist();
    if (!saved.ok) { this.state.providers.pop(); return saved; }
    return { ok: true, value: this.clone(checked.value) };
  }

  update(id, patch) {
    const index = this.state.providers.findIndex(item => item.id === String(id || ''));
    if (index < 0) return { ok: false, error: 'Provider not found' };
    const merged = Object.assign({}, this.state.providers[index], patch || {}, { id: this.state.providers[index].id });
    if (merged.models.length && !merged.models.some(model => model.id === merged.model)) {
      // Replacing the model list (for example after discovery) must keep a
      // valid selection; changing only the model must not introduce an id
      // that is not in the list.
      if (Array.isArray(patch.models)) {
        merged.model = merged.models[0].id;
        merged.modelName = merged.models[0].name;
      } else {
        return { ok: false, error: 'Selected model is not in the provider model list' };
      }
    }
    const checked = this.normalize(merged);
    if (!checked.ok) return checked;
    const previous = this.state.providers[index];
    this.state.providers[index] = checked.value;
    const saved = this.persist();
    if (!saved.ok) { this.state.providers[index] = previous; return saved; }
    return { ok: true, value: this.clone(checked.value) };
  }

  remove(id) {
    const target = String(id || '');
    if (this.state.providers.length <= 1) return { ok: false, error: 'At least one provider is required' };
    const index = this.state.providers.findIndex(item => item.id === target);
    if (index < 0) return { ok: false, error: 'Provider not found' };
    // The active provider is also the default: no replacement has been
    // designated yet, so removal must wait for an explicit default change.
    if (this.state.activeId === target && this.state.defaultId === target) {
      return { ok: false, error: 'Select a different default provider before removing this one' };
    }
    const replacement = this.state.providers.find(provider => provider.id !== target);
    const removed = this.state.providers.splice(index, 1)[0];
    if (this.state.activeId === target) {
      this.state.activeId = this.state.defaultId !== target ? this.state.defaultId : replacement.id;
    }
    if (this.state.defaultId === target) this.state.defaultId = replacement.id;
    const saved = this.persist();
    if (!saved.ok) { this.state.providers.splice(index, 0, removed); return saved; }
    return { ok: true, removedId: removed.id };
  }

  setEnabled(id, on) {
    return this.update(id, { enabled: on === true });
  }

  setDefault(id) {
    if (!this.get(id)) return { ok: false, error: 'Provider not found' };
    this.state.defaultId = String(id);
    const saved = this.persist();
    if (!saved.ok) return saved;
    return { ok: true, value: this.clone(this.get(id)) };
  }

  activate(id) {
    if (!this.get(id)) return { ok: false, error: 'Provider not found' };
    this.state.activeId = String(id);
    const saved = this.persist();
    if (!saved.ok) return saved;
    return { ok: true, value: this.clone(this.getActive()) };
  }

  duplicate(id) {
    const source = this.get(id);
    if (!source) return { ok: false, error: 'Provider not found' };
    const copy = this.clone(source);
    delete copy.id;
    copy.name = (copy.name + ' copy').slice(0, 80);
    copy.lastTest = null;
    return this.add(copy);
  }
}

module.exports = { ProviderConfigManager };
