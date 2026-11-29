'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { validateConfig } = require('./ai-validation');

function defaultElectron() {
  try {
    const mod = require('electron');
    return (mod && typeof mod === 'object' && mod.safeStorage) ? mod : null;
  } catch (_) {
    return null;
  }
}

class AIStorage {
  constructor(options = {}) {
    this.electron = options.electron !== undefined ? options.electron : defaultElectron();
    this.fs = options.fs || fs;
    this.dir = options.userDataDir || path.join(process.cwd(), '.astarix-ai-test');
    this.configFile = path.join(this.dir, 'ai-config.json');
    this.keyFile = path.join(this.dir, 'ai-key.enc');
    this.memorySlots = new Map();
  }

  secureAvailable() {
    const s = this.electron && this.electron.safeStorage;
    if (!s || typeof s.isEncryptionAvailable !== 'function' || typeof s.encryptToString !== 'function') return false;
    try { return s.isEncryptionAvailable() === true; } catch (_) { return false; }
  }

  ensureDir() {
    this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try { this.fs.chmodSync(this.dir, 0o700); } catch (_) {}
  }

  // Each provider owns a separate ciphertext. The slot is hashed so a
  // renderer-supplied id can never become a filesystem path component.
  keyPath(slot = '') {
    if (!slot) return this.keyFile;
    const hash = crypto.createHash('sha256').update(String(slot)).digest('hex').slice(0, 16);
    return path.join(this.dir, 'ai-key-' + hash + '.enc');
  }

  loadConfig() {
    try {
      const raw = JSON.parse(this.fs.readFileSync(this.configFile, 'utf8'));
      const result = validateConfig(raw);
      if (!result.ok) return { config: validateConfig({}).value, error: result.error };
      return { config: result.value, error: '' };
    } catch (_) {
      return { config: validateConfig({}).value, error: '' };
    }
  }

  saveConfig(config) {
    const result = validateConfig(config);
    if (!result.ok) return result;
    this.ensureDir();
    this.fs.writeFileSync(this.configFile, JSON.stringify(result.value, null, 2), { mode: 0o600 });
    try { this.fs.chmodSync(this.configFile, 0o600); } catch (_) {}
    return { ok: true, value: result.value };
  }

  // mode: 'os' uses the OS-backed credential store. 'session' keeps the key
  // only in main-process memory after an explicit user decision. An optional
  // slot isolates the credential of one provider from all others.
  setKey(key, mode = 'os', slot = '') {
    if (typeof key !== 'string' || key.length > 512) return { ok: false, error: 'Invalid API key' };
    const target = this.keyPath(slot);
    if (!key) return this.clearKey(slot);
    if (mode === 'session') {
      this.memorySlots.set(slot, key);
      try { this.fs.unlinkSync(target); } catch (_) {}
      return { ok: true, mode: 'session' };
    }
    if (!this.secureAvailable()) return { ok: false, needsDecision: true };
    try {
      const encrypted = this.electron.safeStorage.encryptToString(key);
      this.ensureDir();
      this.fs.writeFileSync(target, encrypted, { mode: 0o600 });
      try { this.fs.chmodSync(target, 0o600); } catch (_) {}
      this.memorySlots.delete(slot);
      return { ok: true, mode: 'os' };
    } catch (_) {
      return { ok: false, error: 'Secure credential storage failed' };
    }
  }

  getKey(slot = '') {
    const memory = this.memorySlots.get(slot);
    if (memory) return memory;
    if (!this.secureAvailable()) return '';
    const target = this.keyPath(slot);
    try {
      const encrypted = this.fs.readFileSync(target, 'utf8');
      if (!encrypted) return '';
      const key = this.electron.safeStorage.decryptString(encrypted);
      return typeof key === 'string' ? key : '';
    } catch (_) {
      // A stale or machine-bound ciphertext must never break the app.
      try { this.fs.unlinkSync(target); } catch (_) {}
      return '';
    }
  }

  clearKey(slot = '') {
    this.memorySlots.delete(slot);
    try { this.fs.unlinkSync(this.keyPath(slot)); } catch (_) {}
    return { ok: true, mode: 'none' };
  }

  storageMode(slot = '') {
    if (this.memorySlots.get(slot)) return 'session';
    if (this.secureAvailable() && this.fs.existsSync(this.keyPath(slot))) return 'os';
    return 'none';
  }
}

module.exports = { AIStorage };
