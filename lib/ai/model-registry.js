'use strict';

// Model management for one provider. Automatic discovery is optional: a
// model id can always be entered by hand when the API has no model list.
class ModelRegistry {
  constructor(options = {}) {
    this.validation = options.validation;
    if (!this.validation) throw new Error('ModelRegistry needs validation');
  }

  list(definition) { return JSON.parse(JSON.stringify(definition.models || [])); }

  add(definition, raw) {
    const checked = this.validation.validateModel(raw);
    if (!checked.ok) return checked;
    if ((definition.models || []).some(model => model.id === checked.value.id)) return { ok: false, error: 'Model already exists' };
    const models = (definition.models || []).concat([checked.value]);
    if (models.length > this.validation.LIMITS.MAX_MODELS) return { ok: false, error: 'Too many models' };
    return { ok: true, models };
  }

  remove(definition, id) {
    const target = String(id || '');
    const models = (definition.models || []).filter(model => model.id !== target);
    if (models.length === (definition.models || []).length) return { ok: false, error: 'Model not found' };
    const patch = { models };
    if (definition.model === target) {
      if (!models.length) return { ok: false, error: 'A provider needs at least one model' };
      patch.model = models[0].id;
      patch.modelName = models[0].name;
    }
    return { ok: true, patch };
  }

  select(definition, id) {
    const model = (definition.models || []).find(item => item.id === String(id || ''));
    if (!model) return { ok: false, error: 'Model not found' };
    return { ok: true, patch: { model: model.id, modelName: model.name } };
  }

  update(definition, id, raw) {
    const target = String(id || '');
    const models = (definition.models || []).slice();
    const index = models.findIndex(model => model.id === target);
    if (index < 0) return { ok: false, error: 'Model not found' };
    const checked = this.validation.validateModel(raw);
    if (!checked.ok) return checked;
    if (checked.value.id !== target && models.some(model => model.id === checked.value.id)) {
      return { ok: false, error: 'Model already exists' };
    }
    models[index] = checked.value;
    const patch = { models };
    if (definition.model === target) {
      patch.model = checked.value.id;
      patch.modelName = checked.value.name;
    }
    return { ok: true, models, patch };
  }

  parseApi(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) return { ok: false, error: 'Invalid response' };
    const result = [];
    const seen = new Set();
    for (const item of payload.data) {
      const checked = this.validation.validateModel(item && typeof item.id === 'string' ? { id: item.id, name: item.name || item.id } : item);
      if (!checked.ok) continue;
      if (seen.has(checked.value.id)) continue;
      seen.add(checked.value.id);
      result.push(checked.value);
      if (result.length >= this.validation.LIMITS.MAX_MODELS) break;
    }
    if (!result.length) return { ok: false, error: 'No models were returned' };
    return { ok: true, models: result };
  }

  baseUrl(endpoint) {
    return String(endpoint || '').replace(/\/+$/, '').replace(/\/chat\/completions\/?$/i, '');
  }

  headers(definition, key) {
    const headers = { Accept: 'application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    if (definition.organizationId) headers['OpenAI-Organization'] = definition.organizationId;
    if (definition.apiVersion) headers['API-Version'] = definition.apiVersion;
    for (const item of (definition.customHeaders || [])) headers[item.name] = item.value;
    return headers;
  }

  async refresh(definition, fetchImpl, key = '') {
    if (typeof fetchImpl !== 'function') return { ok: false, error: 'Network is unavailable' };
    let response;
    try {
      response = await fetchImpl(this.baseUrl(definition.endpoint) + '/models', {
        method: 'GET',
        headers: this.headers(definition, key),
        redirect: 'manual',
        cache: 'no-store',
      });
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : 'Network error' };
    }
    if (response.status >= 300 && response.status < 400) return { ok: false, error: 'Provider redirect refused' };
    if (!response.ok) return { ok: false, error: 'Provider returned ' + response.status };
    let payload;
    try { payload = await response.json(); } catch (_) { return { ok: false, error: 'Invalid response' }; }
    return this.parseApi(payload);
  }
}

module.exports = { ModelRegistry };
