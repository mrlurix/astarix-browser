'use strict';

const { ProviderBase, LIMITS } = require('./provider-base');
const { ProviderHttpError } = require('./openai-compatible-provider');

function geminiBase(endpoint) {
  return String(endpoint || '').trim().replace(/\/+$/, '').replace(/\/models\/.*$/i, '');
}

function mapMessages(messages) {
  const contents = [];
  let system = '';
  for (const m of messages || []) {
    if (m.role === 'system') {
      system += (system ? '\n\n' : '') + String(m.content || '');
      continue;
    }
    contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content || '') }] });
  }
  return { system, contents };
}

function extractText(json) {
  if (!json || typeof json !== 'object') return '';
  const cands = Array.isArray(json.candidates) ? json.candidates : [];
  const parts = cands[0] && cands[0].content && Array.isArray(cands[0].content.parts) ? cands[0].content.parts : [];
  return parts.map(p => (p && typeof p.text === 'string') ? p.text : '').join('');
}

function parseSseLine(line) {
  const trimmed = String(line).trim();
  if (!trimmed.startsWith('data:')) return null;
  const data = trimmed.slice(5).trim();
  if (!data || data === '[DONE]') return data === '[DONE]' ? { done: true } : null;
  try { return { text: extractText(JSON.parse(data)) }; } catch (_) { return null; }
}

async function readStream(response, onChunk, signal, maxChars) {
  const reader = response.body && response.body.getReader ? response.body.getReader() : null;
  if (!reader) {
    const json = await response.json().catch(() => null);
    const text = extractText(json).slice(0, maxChars);
    if (text) onChunk(text);
    return { text, truncated: extractText(json).length > maxChars };
  }
  const decoder = new TextDecoder();
  let buffer = ''; let total = ''; let done = false; let truncated = false;
  const push = (piece) => {
    if (!piece || truncated) return;
    if (total.length + piece.length > maxChars) {
      const part = piece.slice(0, maxChars - total.length);
      if (part) { total += part; onChunk(part); }
      truncated = true; return;
    }
    total += piece; onChunk(piece);
  };
  const consume = (line) => { const p = parseSseLine(line); if (!p) return; if (p.done) { done = true; return; } push(p.text || ''); };
  while (!done && !truncated) {
    const { value, done: streamDone } = await reader.read();
    if (streamDone) break;
    if (signal && signal.aborted) throw new Error('Request canceled');
    buffer += decoder.decode(value, { stream: true });
    if (buffer.length > 200000) { buffer = ''; truncated = true; break; }
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) { consume(buffer.slice(0, idx)); buffer = buffer.slice(idx + 1); if (done || truncated) break; }
  }
  buffer += decoder.decode();
  if (!done && !truncated && buffer.trim()) consume(buffer);
  try { if (reader.cancel) await reader.cancel(); } catch (_) {}
  return { text: total, truncated };
}

class GeminiProvider extends ProviderBase {
  constructor() {
    super({
      id: 'gemini',
      label: 'Google Gemini',
      capabilities: { streaming: true, temperature: true, maxTokens: true, translation: true, models: true },
    });
  }

  headers(config, key) {
    const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' };
    if (key) headers['x-goog-api-key'] = key;
    for (const item of (config.customHeaders || [])) headers[item.name] = item.value;
    return headers;
  }

  endpoint(config, stream, validateUrl) {
    const base = geminiBase(config.endpoint);
    const model = encodeURIComponent(String(config.model || '').trim());
    const path = `/models/${model}:${stream ? 'streamGenerateContent' : 'generateContent'}`;
    const url = base + path + (stream ? '?alt=sse' : '');
    return validateUrl ? validateUrl(url) : url;
  }

  body(config, messages, stream) {
    const mapped = mapMessages(messages);
    const body = { contents: mapped.contents };
    if (mapped.system) body.systemInstruction = { parts: [{ text: mapped.system }] };
    const generationConfig = {};
    if (typeof config.temperature === 'number') generationConfig.temperature = config.temperature;
    generationConfig.maxOutputTokens = stream ? config.maxTokens : Math.min(64, config.maxTokens);
    body.generationConfig = generationConfig;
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
    const stream = this.supportsStreaming(config);
    const url = this.endpoint(config, stream, validateUrl);
    const response = await doFetch(url, {
      method: 'POST', headers: this.headers(config, key), body: JSON.stringify(this.body(config, messages, stream)),
      signal, redirect: 'manual', cache: 'no-store',
    });
    if (response.status >= 300 && response.status < 400) throw new ProviderHttpError(response.status, 'redirect refused');
    if (!response.ok) {
      let detail = ''; try { detail = redact((await response.text()).slice(0, 1200), [key]); } catch (_) {}
      throw new ProviderHttpError(response.status, detail);
    }
    if (stream) return readStream(response, onChunk || (() => {}), signal, LIMITS.MAX_OUTPUT_CHARS);
    const json = await response.json().catch(() => null);
    const text = extractText(json);
    if (!text) throw new Error('Invalid response');
    const safe = text.slice(0, LIMITS.MAX_OUTPUT_CHARS);
    if (onChunk) onChunk(safe);
    return { text: safe, truncated: text.length > LIMITS.MAX_OUTPUT_CHARS };
  }

  async testConnection(request) {
    const { config, key, signal, fetchImpl, fetch, redact, validateUrl } = request;
    const doFetch = fetchImpl || fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new Error('Network is unavailable');
    const started = Date.now();
    const url = this.endpoint(config, false, validateUrl);
    const response = await doFetch(url, {
      method: 'POST', headers: this.headers(config, key),
      body: JSON.stringify(this.body(config, [{ role: 'user', content: 'Reply with ok.' }], false)),
      signal, redirect: 'manual', cache: 'no-store',
    });
    const latencyMs = Date.now() - started;
    if (response.status >= 300 && response.status < 400) throw new ProviderHttpError(response.status, 'redirect refused');
    if (!response.ok) {
      let detail = ''; try { detail = redact((await response.text()).slice(0, 1200), [key]); } catch (_) {}
      throw new ProviderHttpError(response.status, detail);
    }
    const json = await response.json().catch(() => null);
    if (!extractText(json)) throw new Error('Invalid response');
    return { ok: true, latencyMs };
  }

  async listModels(request) {
    const { config, key, fetchImpl, fetch, validateUrl } = request;
    const doFetch = fetchImpl || fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') throw new Error('Network is unavailable');
    const base = geminiBase(config.endpoint);
    const url = validateUrl ? validateUrl(base + '/models') : (base + '/models');
    const response = await doFetch(url, { method: 'GET', headers: this.headers(config, key), redirect: 'manual', cache: 'no-store' });
    if (!response.ok) throw new ProviderHttpError(response.status, '');
    const json = await response.json().catch(() => ({}));
    const models = Array.isArray(json.models) ? json.models : [];
    return models.map(m => {
      const id = String(m.name || '').replace(/^models\//, '');
      return id ? { id, name: String(m.displayName || id) } : null;
    }).filter(Boolean);
  }
}

module.exports = { GeminiProvider, extractText: extractText };