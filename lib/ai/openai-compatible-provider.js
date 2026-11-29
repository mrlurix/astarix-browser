'use strict';

const { ProviderBase, LIMITS } = require('./provider-base');

function completionUrl(endpoint) {
  if (/\/chat\/completions\/?$/i.test(endpoint)) return endpoint;
  return endpoint.replace(/\/+$/, '') + '/chat/completions';
}

async function readBody(response, onChunk, signal) {
  const reader = response.body && response.body.getReader ? response.body.getReader() : null;
  if (!reader) {
    let json;
    try { json = await response.json(); } catch (_) { return { text: '', truncated: false }; }
    const text = ProviderBase.extractText(json) || '';
    if (text) onChunk(text);
    return { text: text.slice(0, LIMITS.MAX_OUTPUT_CHARS), truncated: text.length > LIMITS.MAX_OUTPUT_CHARS };
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let total = '';
  let done = false;
  let truncated = false;
  const push = (piece) => {
    if (!piece || truncated) return;
    if (total.length + piece.length > LIMITS.MAX_OUTPUT_CHARS) {
      const allowed = LIMITS.MAX_OUTPUT_CHARS - total.length;
      if (allowed > 0) { total += piece.slice(0, allowed); onChunk(piece.slice(0, allowed)); }
      truncated = true;
      return;
    }
    total += piece;
    onChunk(piece);
  };
  const consumeLine = (line) => {
    const parsed = ProviderBase.parseSseLine(line);
    if (!parsed) return;
    if (parsed.done) { done = true; return; }
    push(parsed.text);
  };
  while (!done && !truncated) {
    const { value, done: streamDone } = await reader.read();
    if (streamDone) break;
    if (signal && signal.aborted) throw new Error('Request canceled');
    buffer += decoder.decode(value, { stream: true });
    if (buffer.length > 200000) { buffer = ''; truncated = true; break; }
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      consumeLine(line);
      if (done || truncated) break;
    }
  }
  if (!done && !truncated && buffer.trim()) consumeLine(buffer);
  try { reader.cancel && reader.cancel(); } catch (_) {}
  return { text: total, truncated };
}

class OpenAICompatibleProvider extends ProviderBase {
  constructor() {
    super({
      id: 'openai-compatible',
      label: 'OpenAI-compatible API',
      capabilities: { streaming: true, temperature: true, maxTokens: true, translation: true },
    });
  }

  headers(config, key) {
    const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    return headers;
  }

  requestBody(config, messages, stream) {
    const body = { model: config.model, messages, stream };
    if (this.capabilities.temperature && typeof config.temperature === 'number') body.temperature = config.temperature;
    if (this.capabilities.maxTokens && stream) body.max_tokens = config.maxTokens;
    if (!stream && this.capabilities.maxTokens) body.max_tokens = Math.min(64, config.maxTokens);
    return body;
  }

  async chat(request) {
    const { config, key, messages, signal, fetchImpl, fetch, onChunk, redact, validateUrl } = request;
    const doFetch = fetchImpl || fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new Error('Network is unavailable');
    const url = completionUrl(validateUrl ? validateUrl(config.endpoint) : config.endpoint);
    const response = await doFetch(url, {
      method: 'POST',
      headers: this.headers(config, key),
      body: JSON.stringify(this.requestBody(config, messages, true)),
      signal,
      redirect: 'manual',
      cache: 'no-store',
    });
    if (response.status >= 300 && response.status < 400) throw new Error('Provider redirect refused');
    if (!response.ok) {
      let detail = '';
      try { detail = redact((await response.text()).slice(0, 1200), [key]); } catch (_) {}
      throw new Error(`Provider returned ${response.status}${detail ? ': ' + detail : ''}`);
    }
    const result = await readBody(response, onChunk, signal);
    return result;
  }

  async testConnection(request) {
    const { config, key, signal, fetchImpl, fetch, redact, validateUrl } = request;
    const doFetch = fetchImpl || fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new Error('Network is unavailable');
    const url = completionUrl(validateUrl ? validateUrl(config.endpoint) : config.endpoint);
    const messages = [{ role: 'user', content: 'Reply with ok.' }];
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
    if (response.status >= 300 && response.status < 400) throw new Error('Provider redirect refused');
    if (!response.ok) {
      let detail = '';
      try { detail = redact((await response.text()).slice(0, 1200), [key]); } catch (_) {}
      throw new Error(`Provider returned ${response.status}${detail ? ': ' + detail : ''}`);
    }
    try { await response.text(); } catch (_) {}
    return { ok: true, latencyMs };
  }
}

module.exports = { OpenAICompatibleProvider, completionUrl };
