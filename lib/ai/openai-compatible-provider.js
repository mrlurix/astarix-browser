'use strict';

const { ProviderBase, LIMITS } = require('./provider-base');
const { readStream, readSingle } = require('./streaming-handler');

function completionUrl(endpoint) {
  const raw = String(endpoint || '').trim();
  try {
    // Building through URL keeps a configured query string (for example a
    // tenant or gateway parameter) on the final request path.
    const url = new URL(raw);
    const path = url.pathname.replace(/\/+$/, '');
    if (!/\/chat\/completions$/i.test(path)) url.pathname = path + '/chat/completions';
    url.hash = '';
    return url.toString();
  } catch (_) {
    if (/\/chat\/completions\/?$/i.test(raw)) return raw;
    return raw.replace(/\/+$/, '') + '/chat/completions';
  }
}

// Carries only a status and a redacted detail. The connection tester maps this
// to a stable public result code, so no provider body text reaches the UI.
class ProviderHttpError extends Error {
  constructor(status, detail = '') {
    // The detail is retained only for local debugging. It is never part of
    // the message, so no provider body can reach the renderer as an error.
    super('Provider returned ' + status);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.detail = detail;
  }
}

class OpenAICompatibleProvider extends ProviderBase {
  constructor() {
    super({
      id: 'openai-compatible',
      label: 'OpenAI-compatible API',
      capabilities: { streaming: true, temperature: true, maxTokens: true, translation: true, models: true },
    });
  }

  headers(config, key) {
    const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    if (config.organizationId) headers['OpenAI-Organization'] = config.organizationId;
    if (config.apiVersion) headers['API-Version'] = config.apiVersion;
    for (const item of (config.customHeaders || [])) headers[item.name] = item.value;
    return headers;
  }

  requestBody(config, messages, stream) {
    const body = { model: config.model, messages, stream };
    if (this.capabilities.temperature && typeof config.temperature === 'number') body.temperature = config.temperature;
    if (this.capabilities.maxTokens && stream) body.max_tokens = config.maxTokens;
    if (!stream && this.capabilities.maxTokens) body.max_tokens = Math.min(64, config.maxTokens);
    return body;
  }

  supportsStreaming(config) {
    return config.streaming !== false && this.capabilities.streaming !== false
      && (!config.capabilities || config.capabilities.streaming !== false);
  }

  async chat(request) {
    const { config, key, messages, signal, fetchImpl, fetch, onChunk, redact, validateUrl } = request;
    const doFetch = fetchImpl || fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new Error('Network is unavailable');
    const url = completionUrl(validateUrl ? validateUrl(config.endpoint) : config.endpoint);
    const stream = this.supportsStreaming(config);
    const response = await doFetch(url, {
      method: 'POST',
      headers: this.headers(config, key),
      body: JSON.stringify(this.requestBody(config, messages, stream)),
      signal,
      redirect: 'manual',
      cache: 'no-store',
    });
    if (response.status >= 300 && response.status < 400) throw new ProviderHttpError(response.status, 'redirect refused');
    if (!response.ok) {
      let detail = '';
      try { detail = redact((await response.text()).slice(0, 1200), [key]); } catch (_) {}
      throw new ProviderHttpError(response.status, detail);
    }
    return stream
      ? readStream(response, { onChunk, signal, maxChars: LIMITS.MAX_OUTPUT_CHARS })
      : readSingle(response, { onChunk, maxChars: LIMITS.MAX_OUTPUT_CHARS });
  }

  async testConnection(request) {
    const { config, key, message, signal, fetchImpl, fetch, redact, validateUrl } = request;
    const doFetch = fetchImpl || fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new Error('Network is unavailable');
    const url = completionUrl(validateUrl ? validateUrl(config.endpoint) : config.endpoint);
    const messages = [{ role: 'user', content: message || 'Reply with ok.' }];
    const started = Date.now();
    const response = await doFetch(url, {
      method: 'POST',
      headers: this.headers(config, key),
      body: JSON.stringify(this.requestBody(config, messages, false)),
      signal,
      redirect: 'manual',
      cache: 'no-store',
    });
    const latencyMs = Date.now() - started;
    if (response.status >= 300 && response.status < 400) throw new ProviderHttpError(response.status, 'redirect refused');
    if (!response.ok) {
      let detail = '';
      try { detail = redact((await response.text()).slice(0, 1200), [key]); } catch (_) {}
      throw new ProviderHttpError(response.status, detail);
    }
    const body = await response.text();
    if (!ProviderBase.isCompletionText(body)) throw new Error('Invalid response');
    return { ok: true, latencyMs };
  }
}

module.exports = { OpenAICompatibleProvider, ProviderHttpError, completionUrl };
