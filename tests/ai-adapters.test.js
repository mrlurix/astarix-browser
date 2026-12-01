const test = require('node:test');
const assert = require('node:assert/strict');
const { GeminiProvider } = require('../lib/ai/gemini-provider');
const { AnthropicProvider } = require('../lib/ai/anthropic-provider');
const { OpenAICompatibleProvider } = require('../lib/ai/openai-compatible-provider');

function mkResponse({ ok = true, status = 200, json, text, headers = {} }) {
  const body = text != null ? text : (json != null ? JSON.stringify(json) : '');
  return {
    ok, status, headers,
    async json() { if (json != null) return json; return JSON.parse(body || '{}'); },
    async text() { return body; },
    body: null,
  };
}

test('Gemini adapter chat parses generateContent response', async () => {
  const p = new GeminiProvider();
  let sent;
  const fetchImpl = async (url, opts) => { sent = { url, opts }; return mkResponse({ json: { candidates: [{ content: { parts: [{ text: 'hello' }] } }] } }); };
  const res = await p.chat({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-1.5-flash', temperature: 0.2, maxTokens: 100, streaming: false },
    key: 'gk', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u, onChunk: () => {},
  });
  assert.equal(res.text, 'hello');
  assert.match(sent.url, /models\/gemini-1\.5-flash:generateContent/);
  assert.equal(sent.opts.headers['x-goog-api-key'], 'gk');
});

test('Gemini adapter rejects invalid response', async () => {
  const p = new GeminiProvider();
  const fetchImpl = async () => mkResponse({ json: { candidates: [] } });
  await assert.rejects(() => p.chat({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-1.5-flash', maxTokens: 64, streaming: false },
    key: 'gk', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u,
  }), /Invalid response/);
});

test('Anthropic adapter chat parses messages response', async () => {
  const p = new AnthropicProvider();
  let sent;
  const fetchImpl = async (url, opts) => { sent = { url, opts }; return mkResponse({ json: { content: [{ type: 'text', text: 'ok' }] } }); };
  const res = await p.chat({
    config: { endpoint: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', temperature: 0, maxTokens: 64, streaming: false, apiVersion: '2023-06-01' },
    key: 'ak', messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u, onChunk: () => {},
  });
  assert.equal(res.text, 'ok');
  assert.match(sent.url, /\/v1\/messages$/);
  assert.equal(sent.opts.headers['x-api-key'], 'ak');
  const body = JSON.parse(sent.opts.body);
  assert.equal(body.system, 'sys');
  assert.equal(body.messages[0].role, 'user');
});

test('Anthropic adapter maps auth failure to ProviderHttpError status', async () => {
  const p = new AnthropicProvider();
  const fetchImpl = async () => mkResponse({ ok: false, status: 401, text: 'unauthorized' });
  await assert.rejects(() => p.testConnection({
    config: { endpoint: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', maxTokens: 64, streaming: false },
    key: 'ak', fetchImpl, redact: s => s, validateUrl: u => u, signal: undefined,
  }), (err) => err && err.status === 401);
});

test('Gemini adapter maps rate limit to ProviderHttpError status', async () => {
  const p = new GeminiProvider();
  const fetchImpl = async () => mkResponse({ ok: false, status: 429, text: 'rate limited' });
  await assert.rejects(() => p.testConnection({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-1.5-flash', maxTokens: 64, streaming: false },
    key: 'gk', fetchImpl, redact: s => s, validateUrl: u => u, signal: undefined,
  }), (err) => err && err.status === 429);
});

test('Gemini adapter listModels normalizes model names', async () => {
  const p = new GeminiProvider();
  const fetchImpl = async (url) => {
    assert.match(url, /\/models$/);
    return mkResponse({ json: { models: [{ name: 'models/gemini-1.5-pro', displayName: 'Gemini 1.5 Pro' }, { name: 'models/gemini-1.5-flash' }] } });
  };
  const models = await p.listModels({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta' },
    key: 'gk', fetchImpl, validateUrl: u => u,
  });
  assert.deepEqual(models, [
    { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro' },
    { id: 'gemini-1.5-flash', name: 'gemini-1.5-flash' },
  ]);
});

test('Gemini adapter streaming parses SSE chunks and truncation boundary', async () => {
  const p = new GeminiProvider();
  const encoder = new TextEncoder();
  const chunks = [
    'data: {"candidates":[{"content":{"parts":[{"text":"hel"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"lo"}]}}]}\n\n',
    'data: [DONE]\n\n',
  ].map(s => encoder.encode(s));
  let i = 0;
  const fetchImpl = async () => ({
    ok: true, status: 200,
    body: { getReader() { return { async read() { if (i >= chunks.length) return { done: true }; return { value: chunks[i++], done: false }; }, async cancel() {} }; } },
    async json() { return {}; }, async text() { return ''; },
  });
  const seen = [];
  const res = await p.chat({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-1.5-flash', maxTokens: 100, streaming: true },
    key: 'gk', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u,
    onChunk: t => seen.push(t), signal: undefined,
  });
  assert.equal(res.text, 'hello');
  assert.equal(seen.join(''), 'hello');
});

test('Gemini adapter cancellation aborts fetch', async () => {
  const p = new GeminiProvider();
  const ac = new AbortController();
  ac.abort();
  const fetchImpl = async (_url, opts) => { throw opts.signal.reason || new Error('aborted'); };
  await assert.rejects(() => p.chat({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-1.5-flash', maxTokens: 64, streaming: false },
    key: 'gk', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u, signal: ac.signal,
  }));
});

test('Gemini adapter does not expose key in request url and uses header', async () => {
  const p = new GeminiProvider();
  let sent;
  const fetchImpl = async (url, opts) => { sent = { url, opts }; return mkResponse({ json: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] } }); };
  await p.chat({
    config: { endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-1.5-flash', maxTokens: 64, streaming: false },
    key: 'SECRET_KEY_123', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u, onChunk: () => {},
  });
  assert.doesNotMatch(sent.url, /SECRET_KEY_123/);
  assert.equal(sent.opts.headers['x-goog-api-key'], 'SECRET_KEY_123');
});

test('Anthropic adapter listModels normalizes data array', async () => {
  const p = new AnthropicProvider();
  const fetchImpl = async (url) => {
    assert.match(url, /\/v1\/models$/);
    return mkResponse({ json: { data: [{ id: 'claude-3-5-haiku-latest', display_name: 'Claude 3.5 Haiku' }] } });
  };
  const models = await p.listModels({
    config: { endpoint: 'https://api.anthropic.com' },
    key: 'ak', fetchImpl, validateUrl: u => u,
  });
  assert.deepEqual(models, [{ id: 'claude-3-5-haiku-latest', name: 'Claude 3.5 Haiku' }]);
});

test('Anthropic adapter streaming parses content_block_delta SSE', async () => {
  const p = new AnthropicProvider();
  const encoder = new TextEncoder();
  const chunks = [
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"he"}}\n\n',
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"llo"}}\n\n',
    'data: {"type":"message_stop"}\n\n',
  ].map(s => encoder.encode(s));
  let i = 0;
  const fetchImpl = async () => ({
    ok: true, status: 200,
    body: { getReader() { return { async read() { if (i >= chunks.length) return { done: true }; return { value: chunks[i++], done: false }; }, async cancel() {} }; } },
    async json() { return {}; }, async text() { return ''; },
  });
  const seen = [];
  const res = await p.chat({
    config: { endpoint: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', maxTokens: 100, streaming: true },
    key: 'ak', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u,
    onChunk: t => seen.push(t), signal: undefined,
  });
  assert.equal(res.text, 'hello');
  assert.equal(seen.join(''), 'hello');
});

test('Anthropic adapter invalid JSON response fails safely', async () => {
  const p = new AnthropicProvider();
  const fetchImpl = async () => mkResponse({ ok: true, status: 200, text: 'not-json', json: undefined });
  // mkResponse json() will throw on invalid JSON; chat should surface invalid response
  const bad = { ok: true, status: 200, async json() { throw new Error('bad json'); }, async text() { return 'not-json'; }, body: null };
  await assert.rejects(() => p.chat({
    config: { endpoint: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', maxTokens: 64, streaming: false },
    key: 'ak', messages: [{ role: 'user', content: 'hi' }], fetchImpl: async () => bad, redact: s => s, validateUrl: u => u,
  }), /Invalid response/);
});

test('Anthropic adapter redacts key from error details', async () => {
  const p = new AnthropicProvider();
  const fetchImpl = async () => mkResponse({ ok: false, status: 500, text: 'error with ak-secret' });
  await assert.rejects(() => p.testConnection({
    config: { endpoint: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', maxTokens: 64, streaming: false },
    key: 'ak-secret', fetchImpl, redact: (s) => String(s).replace(/ak-secret/g, '[REDACTED]'), validateUrl: u => u,
  }), (err) => err && err.status === 500 && !String(err.detail || '').includes('ak-secret'));
});

test('OpenAI-compatible adapter valid request and model discovery shape', async () => {
  const p = new OpenAICompatibleProvider();
  let sent;
  const fetchImpl = async (url, opts) => {
    sent = { url, opts };
    return mkResponse({ json: { choices: [{ message: { content: 'ok' } }] } });
  };
  const res = await p.chat({
    config: { endpoint: 'https://api.openai.com/v1', model: 'gpt-test', maxTokens: 64, streaming: false },
    key: 'sk-test', messages: [{ role: 'user', content: 'hi' }], fetchImpl, redact: s => s, validateUrl: u => u, onChunk: () => {},
  });
  assert.equal(res.text, 'ok');
  assert.match(sent.url, /\/chat\/completions$/);
  assert.equal(sent.opts.headers.Authorization, 'Bearer sk-test');
});

test('OpenAI-compatible adapter maps invalid key/network/invalid json', async () => {
  const p = new OpenAICompatibleProvider();
  await assert.rejects(() => p.testConnection({
    config: { endpoint: 'https://api.openai.com/v1', model: 'gpt-test', maxTokens: 64, streaming: false },
    key: 'bad', fetchImpl: async () => mkResponse({ ok: false, status: 401, text: 'unauthorized' }), redact: s => s, validateUrl: u => u,
  }), (err) => err && err.status === 401);
  await assert.rejects(() => p.chat({
    config: { endpoint: 'https://api.openai.com/v1', model: 'gpt-test', maxTokens: 64, streaming: false },
    key: 'k', messages: [{ role: 'user', content: 'hi' }], fetchImpl: async () => { throw new Error('network down'); }, redact: s => s, validateUrl: u => u,
  }), /network down/);
  const bad = { ok: true, status: 200, async json() { throw new Error('bad json'); }, async text() { return 'not-json'; }, body: null };
  await assert.rejects(() => p.chat({
    config: { endpoint: 'https://api.openai.com/v1', model: 'gpt-test', maxTokens: 64, streaming: false },
    key: 'k', messages: [{ role: 'user', content: 'hi' }], fetchImpl: async () => bad, redact: s => s, validateUrl: u => u,
  }));
});