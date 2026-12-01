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
  MAX_DESCRIPTION: 240,
  MAX_PROVIDERS: 50,
  MAX_MODELS: 100,
  MAX_HEADERS: 16,
  MAX_HEADER_NAME: 64,
  MAX_HEADER_VALUE: 256,
  MAX_ORG: 120,
  MAX_API_VERSION: 60,
  MAX_PROTOCOL: 40,
});

const PROTOCOLS = Object.freeze(['openai-compatible', 'custom-adapter']);

// A header may add product-specific metadata, but it must never replace the
// controls the main process owns. Denying these names stops a renderer from
// smuggling a second credential, overriding Host for DNS pinning, or changing
// the framing of the pinned request.
const FORBIDDEN_HEADERS = Object.freeze(new Set([
  'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'host',
  'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te',
  'trailer', 'expect', 'origin', 'referer', 'content-type', 'accept',
  'accept-encoding', 'proxy-connection', 'keep-alive',
]));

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

function isBlockedIpv4Parts(p) {
  if (!p) return false;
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

// Canonicalizes IPv6 text to 16 bytes. Node's URL parser rewrites an embedded
// dotted IPv4 address to hex (`::ffff:169.254.169.254` becomes
// `::ffff:a9fe:a9fe`), so a text-only dotted check is not sufficient.
function ipv6Bytes(ip) {
  let value = String(ip).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const dotted = value.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = ipv4Parts(dotted[1]);
    if (!parts) return null;
    value = value.slice(0, dotted.index)
      + ((parts[0] << 8) | parts[1]).toString(16) + ':'
      + ((parts[2] << 8) | parts[3]).toString(16);
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length > 7) return null;
  const groups = left.concat(Array(8 - left.length - right.length).fill('0'), right);
  if (groups.length !== 8) return null;
  const bytes = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    const number = parseInt(group, 16);
    bytes.push(number >> 8, number & 255);
  }
  return bytes;
}

function embeddedIpv4(bytes) {
  if (!bytes) return null;
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and ISATAP
  // (::5efe:a.b.c.d) all carry the v4 address in the last four bytes.
  const mapped = bytes.slice(0, 10).every(b => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  const compatible = bytes.slice(0, 12).every(b => b === 0);
  const isatap = bytes[8] === 0 && bytes[9] === 0 && bytes[10] === 0x5e && bytes[11] === 0xfe;
  // IPv4-translated form from RFC 6052: ::ffff:0:0:0/96.
  const translated = bytes.slice(0, 8).every(b => b === 0) && bytes[8] === 0xff && bytes[9] === 0xff && bytes[10] === 0 && bytes[11] === 0;
  if (mapped || compatible || isatap || translated) return [bytes[12], bytes[13], bytes[14], bytes[15]];
  return null;
}

// Returns true for addresses that must never be used as an AI endpoint.
// Loopback is handled separately and is only allowed with explicit consent.
function isBlockedIp(ip) {
  const value = String(ip).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!value || value === '::' || value === '0.0.0.0') return true;
  const p = ipv4Parts(value);
  if (p) return isBlockedIpv4Parts(p);
  const bytes = ipv6Bytes(value);
  if (!bytes) return false;
  // 6to4, Teredo and NAT64 embed a v4 destination in transition prefixes.
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return true;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return true;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0xdb && bytes[3] === 0x08) return true; // documentation prefix
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return true;
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && bytes[4] === 0x00 && bytes[5] === 0x01) return true;
  const embedded = embeddedIpv4(bytes);
  if (embedded && isBlockedIpv4Parts(embedded)) return true;
  if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true; // fec0::/10 site local
  if (bytes[0] === 0xff) return true; // multicast
  return false;
}

function isLoopbackIp(ip) {
  const value = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  const p = ipv4Parts(value);
  if (p) return p[0] === 127;
  const bytes = ipv6Bytes(value);
  if (!bytes) return false;
  if (bytes.slice(0, 15).every(b => b === 0) && bytes[15] === 1) return true; // ::1
  const embedded = embeddedIpv4(bytes);
  return !!embedded && embedded[0] === 127;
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

const ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

function validateId(value) {
  const id = cleanText(value, 40);
  if (id === null || !ID_PATTERN.test(id)) return fail('Invalid identifier');
  return ok(id);
}

function validateHeaders(raw) {
  if (raw === undefined || raw === null) return ok([]);
  if (!Array.isArray(raw) || raw.length > LIMITS.MAX_HEADERS) return fail('Too many custom headers');
  const seen = new Set();
  const result = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail('Invalid custom header');
    const name = cleanText(item.name, LIMITS.MAX_HEADER_NAME);
    const value = cleanText(item.value, LIMITS.MAX_HEADER_VALUE);
    if (name === null || value === null || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return fail('Invalid custom header name');
    const lower = name.toLowerCase();
    if (FORBIDDEN_HEADERS.has(lower) || seen.has(lower)) return fail('Custom header is not allowed');
    seen.add(lower);
    if (/[\r\n]/.test(value)) return fail('Invalid custom header value');
    result.push({ name, value });
  }
  return ok(result);
}

function validateModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Invalid model');
  const id = cleanText(raw.id, LIMITS.MAX_MODEL);
  if (id === null || !id.trim()) return fail('Invalid model id');
  const name = cleanText(raw.name == null ? id : raw.name, LIMITS.MAX_MODEL);
  if (name === null || !name.trim()) return fail('Invalid model name');
  const caps = validateCapabilities(raw.capabilities || {});
  if (!caps.ok) return caps;
  let contextWindow = null;
  if (raw.contextWindow !== undefined && raw.contextWindow !== null && raw.contextWindow !== '') {
    const cw = Number(raw.contextWindow);
    if (Number.isInteger(cw) && cw > 0 && cw <= 20000000) contextWindow = cw;
  }
  return ok({
    id: id.trim(),
    name: name.trim(),
    contextWindow,
    capabilities: caps.value,
  });
}

function validateModels(raw) {
  if (raw === undefined || raw === null) return ok([]);
  if (!Array.isArray(raw) || raw.length > LIMITS.MAX_MODELS) return fail('Too many models');
  const seen = new Set();
  const result = [];
  for (const item of raw) {
    const checked = validateModel(item);
    if (!checked.ok) return checked;
    if (seen.has(checked.value.id)) return fail('Duplicate model id');
    seen.add(checked.value.id);
    result.push(checked.value);
  }
  return ok(result);
}

function validateCapabilities(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const fallback = {
    streaming: true, temperature: true, maxTokens: true, translation: true, models: false,
    vision: false, tools: false, jsonOutput: false, functionCalling: false,
  };
  const result = {};
  for (const key of Object.keys(fallback)) result[key] = source[key] === undefined ? fallback[key] : source[key] === true;
  if (source.contextWindow === undefined || source.contextWindow === null || source.contextWindow === '') {
    result.contextWindow = null;
  } else {
    const cw = Number(source.contextWindow);
    result.contextWindow = Number.isInteger(cw) && cw > 0 && cw <= 20000000 ? cw : null;
  }
  return ok(result);
}

// Normalizes a full provider definition. The renderer never supplies a key
// through this path; keys are written only through the dedicated key IPC.
function validateProviderDefinition(raw, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Invalid provider');
  const id = validateId(raw.id);
  if (!id.ok) return id;
  const name = validateName(raw.name, 'Custom provider');
  if (!name.ok) return name;
  const description = cleanText(raw.description == null ? '' : raw.description, LIMITS.MAX_DESCRIPTION);
  if (description === null) return fail('Invalid description');
  const protocol = cleanText(raw.protocol == null ? 'openai-compatible' : raw.protocol, LIMITS.MAX_PROTOCOL);
  if (protocol === null || !PROTOCOLS.includes(protocol)) return fail('Unsupported protocol');
  const adapterId = validateId(raw.adapterId == null ? 'openai-compatible' : raw.adapterId);
  if (!adapterId.ok) return adapterId;
  if (protocol === 'openai-compatible' && adapterId.value !== 'openai-compatible') return fail('Protocol and adapter do not match');
  const allowLocal = raw.allowLocal === true;
  const endpoint = validateEndpoint(raw.endpoint == null ? DEFAULTS.endpoint : raw.endpoint, { allowLocal });
  if (!endpoint.ok) return endpoint;
  const model = cleanText(raw.model == null ? DEFAULTS.model : raw.model, LIMITS.MAX_MODEL);
  if (model === null || !model.trim()) return fail('Invalid model');
  const modelName = cleanText(raw.modelName == null || raw.modelName === '' ? model : raw.modelName, LIMITS.MAX_MODEL);
  if (modelName === null || !modelName.trim()) return fail('Invalid model name');
  const headers = validateHeaders(raw.customHeaders);
  if (!headers.ok) return headers;
  const models = validateModels(raw.models);
  if (!models.ok) return models;
  const capabilities = validateCapabilities(raw.capabilities);
  if (!capabilities.ok) return capabilities;
  const organizationId = cleanText(raw.organizationId == null ? '' : raw.organizationId, LIMITS.MAX_ORG);
  const apiVersion = cleanText(raw.apiVersion == null ? '' : raw.apiVersion, LIMITS.MAX_API_VERSION);
  if (organizationId === null || apiVersion === null) return fail('Invalid advanced setting');
  const temperature = typeof raw.temperature === 'number' && isFinite(raw.temperature)
    ? Math.min(2, Math.max(0, raw.temperature)) : DEFAULTS.temperature;
  const maxTokens = Number.isInteger(raw.maxTokens)
    ? Math.min(LIMITS.MAX_TOKENS, Math.max(LIMITS.MIN_TOKENS, raw.maxTokens)) : DEFAULTS.maxTokens;
  const timeoutMs = Number.isInteger(raw.timeoutMs)
    ? Math.min(LIMITS.MAX_TIMEOUT, Math.max(LIMITS.MIN_TIMEOUT, raw.timeoutMs)) : DEFAULTS.timeoutMs;
  const presetId = cleanText(raw.presetId == null ? '' : raw.presetId, 40);
  if (presetId === null) return fail('Invalid preset');
  let lastTest = null;
  if (raw.lastTest && typeof raw.lastTest === 'object' && !Array.isArray(raw.lastTest)) {
    const code = cleanText(raw.lastTest.code, 40);
    if (code === null || !/^[a-z-]{1,40}$/.test(code)) return fail('Invalid connection status');
    lastTest = {
      code,
      latencyMs: Number.isInteger(raw.lastTest.latencyMs) ? Math.max(0, raw.lastTest.latencyMs) : 0,
      at: Number.isFinite(raw.lastTest.at) ? raw.lastTest.at : Date.now(),
    };
  }
  return ok({
    id: id.value,
    name: name.value,
    description: description.trim(),
    protocol: protocol.trim(),
    adapterId: adapterId.value,
    endpoint: endpoint.value.value,
    allowLocal,
    model: model.trim(),
    modelName: modelName.trim(),
    models: models.value,
    customHeaders: headers.value,
    organizationId: organizationId.trim(),
    apiVersion: apiVersion.trim(),
    streaming: raw.streaming !== false,
    capabilities: capabilities.value,
    enabled: raw.enabled === true,
    temperature,
    maxTokens,
    timeoutMs,
    presetId: presetId.trim(),
    lastTest,
  });
}

function validateProvidersDocument(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Invalid provider store');
  if (raw.version !== 1 || !Array.isArray(raw.providers)) return fail('Invalid provider store');
  if (raw.providers.length < 1 || raw.providers.length > LIMITS.MAX_PROVIDERS) return fail('Invalid provider count');
  const seen = new Set();
  const providers = [];
  for (const item of raw.providers) {
    const checked = validateProviderDefinition(item);
    if (!checked.ok) return checked;
    if (seen.has(checked.value.id)) return fail('Duplicate provider id');
    seen.add(checked.value.id);
    providers.push(checked.value);
  }
  const activeId = validateId(raw.activeId == null ? providers[0].id : raw.activeId);
  if (!activeId.ok || !seen.has(activeId.value)) return fail('Invalid active provider');
  const defaultId = validateId(raw.defaultId == null ? activeId.value : raw.defaultId);
  if (!defaultId.ok || !seen.has(defaultId.value)) return fail('Invalid default provider');
  return ok({ version: 1, activeId: activeId.value, defaultId: defaultId.value, providers });
}

module.exports = {
  LIMITS, MODES, DEFAULTS, PROTOCOLS, FORBIDDEN_HEADERS,
  validateEndpoint, assertResolvedAddress, validateKey, validateName,
  validateConfig, validateMessages, validateChatPayload,
  sanitizePageText, stripSensitiveUrl, redact,
  isBlockedIp, isLoopbackIp, isLoopbackHost,
  validateId, validateHeaders, validateModel, validateModels,
  validateProviderDefinition, validateProvidersDocument,
};
