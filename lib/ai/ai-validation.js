'use strict';

// Strict, dependency-free validation for the AI service. Every value that
// crosses the preload boundary is re-validated here in the main process.

const net = require('net');

const LIMITS = Object.freeze({
  MAX_ENDPOINT: 2000,
  MAX_KEY: 512,
  MAX_NAME: 80,
  MAX_MODEL: 120,
  MAX_MESSAGES: 40,
  MAX_MESSAGE_CHARS: 12000,
  MAX_TOTAL_PROMPT: 60000,
  MAX_PAGE_CHARS: 24000,
  MAX_URL: 2000,
  MAX_OUTPUT_CHARS: 60000,
  MIN_TIMEOUT: 5000,
  MAX_TIMEOUT: 120000,
  MIN_TOKENS: 64,
  MAX_TOKENS: 8192,
});

const MODES = Object.freeze([
  'ask', 'summarize-short', 'summarize-detailed', 'explain', 'ask-page',
  'translate', 'rewrite', 'search-help', 'connection-test',
]);

const DEFAULTS = Object.freeze({
  enabled: false,
  providerId: 'openai-compatible',
  displayName: 'OpenAI-compatible',
  endpoint: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  temperature: 0.3,
  maxTokens: 1200,
  timeoutMs: 30000,
  allowLocal: false,
});

function ok(value) { return { ok: true, value }; }
function fail(error) { return { ok: false, error }; }
function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  // Keep newlines and tabs; drop every other control character.
  const cleaned = value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  return cleaned.length <= max ? cleaned : null;
}

function ipv4Parts(ip) {
  const p = String(ip).split('.');
  if (p.length !== 4) return null;
  const nums = p.map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

// Returns true for addresses that must never be used as an AI endpoint.
// Loopback is handled separately and is only allowed with explicit consent.
function isBlockedIp(ip) {
  const value = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (!value || value === '::' || value === '0.0.0.0') return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
  const candidate = mapped ? mapped[1] : value;
  const p = ipv4Parts(candidate);
  if (p) {
    const [a, b] = p;
    if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    return false;
  }
  if (/^(fc|fd)[0-9a-f]*:?/i.test(candidate)) return true; // unique local
  if (/^fe[89ab]/i.test(candidate)) return true; // link local
  if (/^fec0/i.test(candidate)) return true; // deprecated site-local
  if (/^ff/i.test(candidate)) return true; // multicast
  if (/(^|:)127\.0\.0\.1$/i.test(candidate)) return true; // embedded loopback
  return false;
}

function isLoopbackIp(ip) {
  const value = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (value === '::1' || value === '0:0:0:0:0:0:0:1' || value === '::ffff:127.0.0.1') return true;
  const p = ipv4Parts(value);
  return !!p && p[0] === 127;
}

function isLoopbackHost(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || isLoopbackIp(h);
}

function isBlockedHostname(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return h === '' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa') || isBlockedIp(h);
}

// Validates a provider endpoint at configuration time. DNS resolution is
// checked again on every request in ai-manager to stop DNS rebinding.
function validateEndpoint(value, options = {}) {
  if (typeof value !== 'string' || !value || value.length > LIMITS.MAX_ENDPOINT) return fail('Invalid endpoint');
  const raw = value.trim();
  if (!raw || /[\x00-\x1f\x7f]/.test(raw)) return fail('Invalid endpoint');
  let parsed;
  try { parsed = new URL(raw); } catch (_) { return fail('Invalid endpoint'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fail('Only http and https endpoints are supported');
  if (parsed.username || parsed.password) return fail('Credentials in the endpoint URL are not allowed');
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return fail('Invalid endpoint');
  const loopback = isLoopbackHost(host);
  if (parsed.protocol === 'http:' && !(options.allowLocal === true && loopback)) {
    return fail('HTTPS is required unless a local loopback endpoint is explicitly allowed');
  }
  if (isBlockedHostname(host) && !loopback) return fail('Private or special-purpose addresses are not allowed');
  if (options.allowLocal !== true && loopback) return fail('Local endpoints must be explicitly enabled');
  const canonical = parsed.toString();
  if (canonical.length > LIMITS.MAX_ENDPOINT) return fail('Endpoint is too long');
  return ok({ value: canonical, host, protocol: parsed.protocol, loopback });
}

function assertResolvedAddress(addresses, allowLocal) {
  if (!Array.isArray(addresses) || addresses.length === 0) return fail('Endpoint could not be resolved');
  for (const entry of addresses) {
    const address = typeof entry === 'string' ? entry : entry.address;
    if (!address) return fail('Endpoint could not be resolved');
    const loopback = isLoopbackIp(address);
    if (isBlockedIp(address) && !(allowLocal === true && loopback)) return fail('Resolved address is not allowed');
  }
  return ok(true);
}

function validateKey(value) {
  if (value === '' || value === null || value === undefined) return ok('');
  const key = cleanText(value, LIMITS.MAX_KEY);
  if (key === null) return fail('Invalid API key');
  return ok(key.trim());
}

function validateName(value, fallback) {
  const name = cleanText(value == null ? fallback : value, LIMITS.MAX_NAME);
  if (name === null || !name.trim()) return fail('Invalid display name');
  return ok(name.trim());
}

function validateConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Invalid configuration');
  const src = raw;
  const allowLocal = src.allowLocal === true;
  const enabled = src.enabled === undefined ? DEFAULTS.enabled : src.enabled === true;
  const providerId = cleanText(src.providerId == null ? DEFAULTS.providerId : src.providerId, 40);
  if (providerId === null || !/^[a-z0-9-]{1,40}$/.test(providerId)) return fail('Invalid provider');
  const displayName = validateName(src.displayName, DEFAULTS.displayName);
  if (!displayName.ok) return displayName;
  const endpoint = validateEndpoint(src.endpoint == null ? DEFAULTS.endpoint : src.endpoint, { allowLocal });
  if (!endpoint.ok) return endpoint;
  const model = cleanText(src.model == null ? DEFAULTS.model : src.model, LIMITS.MAX_MODEL);
  if (model === null || !model.trim()) return fail('Invalid model');
  const temperature = typeof src.temperature === 'number' && isFinite(src.temperature)
    ? Math.min(2, Math.max(0, src.temperature)) : DEFAULTS.temperature;
  const maxTokens = Number.isInteger(src.maxTokens)
    ? Math.min(LIMITS.MAX_TOKENS, Math.max(LIMITS.MIN_TOKENS, src.maxTokens)) : DEFAULTS.maxTokens;
  const timeoutMs = Number.isInteger(src.timeoutMs)
    ? Math.min(LIMITS.MAX_TIMEOUT, Math.max(LIMITS.MIN_TIMEOUT, src.timeoutMs)) : DEFAULTS.timeoutMs;
  return ok({
    enabled,
    providerId: providerId.trim(),
    displayName: displayName.value,
    endpoint: endpoint.value.value,
    model: model.trim(),
    temperature,
    maxTokens,
    timeoutMs,
    allowLocal,
  });
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > LIMITS.MAX_MESSAGES) return fail('Invalid conversation');
  let total = 0;
  const result = [];
  for (const item of messages) {
    if (!item || typeof item !== 'object') return fail('Invalid message');
    // System instructions belong to the main process only. A renderer must
    // never be able to replace the safety rules with its own system message.
    if (item.role !== 'user' && item.role !== 'assistant') return fail('Invalid message role');
    const content = cleanText(item.content, LIMITS.MAX_MESSAGE_CHARS);
    if (content === null || !content.trim()) return fail('Invalid message content');
    total += content.length;
    if (total > LIMITS.MAX_TOTAL_PROMPT) return fail('Conversation is too long');
    result.push({ role: item.role, content });
  }
  return ok(result);
}

function validateChatPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Invalid request');
  if (!MODES.includes(payload.mode)) return fail('Unsupported action');
  const requestId = cleanText(payload.requestId, 40);
  if (requestId === null || !/^[a-z0-9-]{1,40}$/.test(requestId)) return fail('Invalid request id');
  const messages = validateMessages(payload.messages);
  if (!messages.ok) return messages;
  let pageContext = null;
  if (payload.pageContext !== undefined && payload.pageContext !== null) {
    const ctx = payload.pageContext;
    if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return fail('Invalid page context');
    if (ctx.consent !== true) return fail('Page content may only be sent after explicit consent');
    const text = cleanText(ctx.text, LIMITS.MAX_PAGE_CHARS);
    if (text === null) return fail('Page content is too large');
    let url = ctx.url === undefined || ctx.url === null ? '' : cleanText(ctx.url, LIMITS.MAX_URL);
    if (url === null) return fail('Invalid page URL');
    if (url && !/^https?:\/\//i.test(url)) return fail('Invalid page URL');
    pageContext = { consent: true, text, url };
  }
  return ok({ requestId, mode: payload.mode, messages: messages.value, pageContext });
}

function stripSensitiveUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const parsed = new URL(value.slice(0, LIMITS.MAX_URL));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    const sensitive = /^(token|key|apikey|api_key|auth|authorization|session|password|passwd|secret|code|state|sig|signature|otp|email|user|username|uid)$/i;
    for (const name of Array.from(parsed.searchParams.keys())) {
      if (sensitive.test(name)) parsed.searchParams.delete(name);
    }
    return parsed.toString().slice(0, LIMITS.MAX_URL);
  } catch (_) {
    return '';
  }
}

function sanitizePageText(text, url) {
  const body = cleanText(text == null ? '' : text, LIMITS.MAX_PAGE_CHARS) || '';
  const safeUrl = stripSensitiveUrl(url);
  const lines = body.split('\n').map(line => line.trim().slice(0, 1500)).filter(Boolean);
  const collapsed = lines.join('\n').replace(/\n{3,}/g, '\n\n').slice(0, LIMITS.MAX_PAGE_CHARS);
  // Delimiters are escaped so page text cannot impersonate the wrapper.
  const escaped = collapsed.replace(/<\s*\/?\s*astarix_page/gi, '‹ astarix_page');
  return `Source: ${safeUrl || 'unknown'}\n<astarix_page>\n${escaped}\n</astarix_page>`;
}

function redact(text, secrets = []) {
  let out = typeof text === 'string' ? text : String(text || '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) out = out.split(secret).join('[REDACTED]');
  }
  out = out
    .replace(/sk-[A-Za-z0-9_-]{6,}/gi, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s,;]{4,}/gi, '$1=[REDACTED]')
    .replace(/\b[A-Fa-f0-9]{40,}\b/g, '[REDACTED]');
  return out.slice(0, 400);
}

module.exports = {
  LIMITS, MODES, DEFAULTS,
  validateEndpoint, assertResolvedAddress, validateKey, validateName,
  validateConfig, validateMessages, validateChatPayload,
  sanitizePageText, stripSensitiveUrl, redact,
  isBlockedIp, isLoopbackIp, isLoopbackHost,
};
