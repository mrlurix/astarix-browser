// ─────────────────────────────────────────────────────────────
// Crash-tolerant session persistence. The renderer sends a small,
// validated snapshot; this module owns the file and atomic replace.
// No cookies, storage contents, form values or tokens are stored.
// ─────────────────────────────────────────────────────────────

const fs = require('fs');
const path = require('path');
const { sanitizeSession } = require('./validation');

function emptySession() {
  return { version: 1, activeTabId: null, tabCounter: 0, tabs: [] };
}

function loadSession(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 128 * 1024) return emptySession();
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return sanitizeSession(raw) || emptySession();
  } catch (_) {
    return emptySession();
  }
}

function saveSession(file, raw) {
  const snapshot = sanitizeSession(raw);
  if (!snapshot) throw new Error('Invalid session snapshot');
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = file + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    throw err;
  }
}

module.exports = { emptySession, loadSession, saveSession };
