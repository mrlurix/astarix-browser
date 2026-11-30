'use strict';

// Page-disclosure consent state machine. It lives in the main-process layer
// and never accepts a "user said yes" flag from a renderer. A token exists
// only after begin() followed by approve(), and approve() is called by the
// main process after its own dialog returned an affirmative answer.

const crypto = require('crypto');

const DEFAULT_TTL_MS = 60000;

function length(value) { return String(value).length; }

function normalize(context) {
  const src = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
  const messages = Array.isArray(src.messages) ? src.messages.slice(0, 40).map(item => ({
    role: String((item && item.role) || ''),
    content: String((item && item.content) || ''),
  })) : [];
  const pageSrc = src.page && typeof src.page === 'object' && !Array.isArray(src.page) ? src.page : {};
  return {
    requestId: String(src.requestId || ''),
    mode: String(src.mode || ''),
    messages,
    page: { text: String(pageSrc.text || ''), url: String(pageSrc.url || '') },
    providerId: String(src.providerId || ''),
    model: String(src.model || ''),
    tabId: src.tabId === undefined || src.tabId === null ? '' : String(src.tabId),
  };
}

// Every field is length-prefixed, so newlines or separators inside one field
// can never make two different disclosures produce the same fingerprint.
function fingerprintOf(context) {
  const parts = [
    context.requestId,
    context.mode,
    context.messages.map(item =>
      length(item.role) + ':' + item.role + length(item.content) + ':' + item.content).join('|'),
    context.page.text,
    context.page.url,
    context.providerId,
    context.model,
    context.tabId,
  ];
  return parts.map(part => length(part) + ':' + part).join('||');
}

class ConsentManager {
  constructor(options = {}) {
    this.crypto = options.crypto || crypto;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.ttlMs = Number.isFinite(options.ttlMs) ? options.ttlMs : DEFAULT_TTL_MS;
    this.pending = new Map();
    this.records = new Map();
  }

  prune() {
    const now = this.now();
    for (const [id, entry] of this.pending) {
      if (now - entry.at > this.ttlMs) this.pending.delete(id);
    }
    for (const [token, record] of this.records) {
      if (now - record.at > this.ttlMs) this.records.delete(token);
    }
  }

  // The renderer may only start a request. It does not receive an approval
  // capability here; the returned object is just an acknowledgement.
  begin(requestId, tabId) {
    this.prune();
    const id = String(requestId || '');
    if (!id) return { ok: false, error: 'Invalid consent request id' };
    if (this.pending.has(id)) return { ok: false, error: 'A consent request with this id is already pending' };
    this.pending.set(id, {
      at: this.now(),
      tabId: tabId === undefined || tabId === null ? '' : String(tabId),
    });
    return { ok: true };
  }

  // Called exclusively by the main process after its own dialog is answered.
  approve(requestId, context, tabId) {
    this.prune();
    const id = String(requestId || '');
    const entry = this.pending.get(id);
    if (!entry) return { ok: false, error: 'No pending consent request' };
    if (tabId !== undefined && tabId !== null && entry.tabId !== String(tabId)) {
      return { ok: false, error: 'Consent request belongs to another tab' };
    }
    this.pending.delete(id);
    const normalized = normalize(Object.assign({}, context, {
      requestId: id,
      tabId: tabId === undefined || tabId === null ? entry.tabId : tabId,
    }));
    const token = this.crypto.randomBytes(24).toString('hex');
    this.records.set(token, {
      at: this.now(),
      context: normalized,
      fingerprint: fingerprintOf(normalized),
    });
    return { ok: true, token };
  }

  cancel(requestId) {
    const id = String(requestId || '');
    const removedPending = this.pending.delete(id);
    let removedRecord = false;
    for (const [token, record] of this.records) {
      if (record.context.requestId === id) {
        this.records.delete(token);
        removedRecord = true;
      }
    }
    return { ok: removedPending || removedRecord };
  }

  clearTab(tabId) {
    const id = tabId === undefined || tabId === null ? '' : String(tabId);
    for (const [key, entry] of this.pending) {
      if (entry.tabId === id) this.pending.delete(key);
    }
    for (const [token, record] of this.records) {
      if (record.context.tabId === id) this.records.delete(token);
    }
    return { ok: true };
  }

  clear() {
    this.pending.clear();
    this.records.clear();
    return { ok: true };
  }

  // Single use. The record is removed even if the supplied context differs,
  // so a failed guess cannot be retried against the same token.
  consume(token, context) {
    const key = String(token || '');
    const record = this.records.get(key);
    this.records.delete(key);
    if (!record) return { ok: false, error: 'Page consent is required' };
    if (this.now() - record.at > this.ttlMs) return { ok: false, error: 'Page consent has expired' };
    this.prune();
    if (fingerprintOf(normalize(context)) !== record.fingerprint) {
      return { ok: false, error: 'Page consent does not match this request' };
    }
    return { ok: true, page: Object.assign({}, record.context.page) };
  }

  digest(context) {
    return crypto.createHash('sha256').update(fingerprintOf(normalize(context))).digest('hex');
  }
}

module.exports = { ConsentManager, DEFAULT_TTL_MS };
