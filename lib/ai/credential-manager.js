'use strict';

// Owns provider credentials. The renderer never receives an instance of this
// class or any value produced by get(): it only sees boolean status flags.
class CredentialManager {
  constructor(options = {}) {
    this.storage = options.storage;
    this.validation = options.validation;
    if (!this.storage || !this.validation) throw new Error('CredentialManager needs storage and validation');
  }

  // The migrated single-provider configuration keeps the original key file so
  // an existing installation does not lose its saved credential.
  slot(id) {
    const checked = this.validation.validateId(id);
    return checked.ok && checked.value !== 'primary' ? checked.value : '';
  }

  has(id) { return !!this.storage.getKey(this.slot(id)); }

  mode(id) { return this.storage.storageMode(this.slot(id)); }

  get(id) { return this.storage.getKey(this.slot(id)); }

  set(id, key, decision) {
    const checked = this.validation.validateKey(key);
    if (!checked.ok) return { ok: false, error: checked.error };
    if (!checked.value) return this.clear(id);
    const saved = this.storage.setKey(checked.value, decision === 'session' ? 'session' : 'os', this.slot(id));
    if (saved.needsDecision) return { ok: false, needsDecision: true };
    if (!saved.ok) return { ok: false, error: saved.error || 'Could not store the key' };
    return { ok: true, mode: saved.mode };
  }

  clear(id) {
    this.storage.clearKey(this.slot(id));
    return { ok: true, mode: 'none' };
  }
}

module.exports = { CredentialManager };
