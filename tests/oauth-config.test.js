const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveGoogleOAuthConfig } = require('../lib/account-manager');

function mkd() { return fs.mkdtempSync(path.join(os.tmpdir(), 'astarix-oauth-')); }

test('resolveGoogleOAuthConfig prefers env var', () => {
  const dir = mkd();
  fs.writeFileSync(path.join(dir, 'oauth-config.json'), JSON.stringify({ googleClientId: 'file-client' }));
  const cfg = resolveGoogleOAuthConfig({ env: { ASTARIX_GOOGLE_CLIENT_ID: 'env-client' }, userDataDir: dir });
  assert.equal(cfg.clientId, 'env-client');
  assert.equal(cfg.configured, true);
  assert.equal(cfg.source, 'env');
});

test('resolveGoogleOAuthConfig reads userData oauth-config.json', () => {
  const dir = mkd();
  fs.writeFileSync(path.join(dir, 'oauth-config.json'), JSON.stringify({ googleClientId: 'file-client' }));
  const cfg = resolveGoogleOAuthConfig({ env: {}, userDataDir: dir });
  assert.equal(cfg.clientId, 'file-client');
  assert.equal(cfg.configured, true);
  assert.equal(cfg.source, 'userData');
});

test('resolveGoogleOAuthConfig returns unconfigured when missing', () => {
  const dir = mkd();
  const cfg = resolveGoogleOAuthConfig({ env: {}, userDataDir: dir });
  assert.equal(cfg.clientId, '');
  assert.equal(cfg.configured, false);
});

test('resolveGoogleOAuthConfig handles malformed json', () => {
  const dir = mkd();
  fs.writeFileSync(path.join(dir, 'oauth-config.json'), '{bad');
  const cfg = resolveGoogleOAuthConfig({ env: {}, userDataDir: dir });
  assert.equal(cfg.configured, false);
});

test('resolveGoogleOAuthConfig checks portable dir fallback', () => {
  const user = mkd();
  const portable = mkd();
  fs.writeFileSync(path.join(portable, 'oauth-config.json'), JSON.stringify({ googleClientId: 'portable-client' }));
  const cfg = resolveGoogleOAuthConfig({ env: {}, userDataDir: user, portableDir: portable });
  assert.equal(cfg.clientId, 'portable-client');
  assert.equal(cfg.source, 'portableDir');
});
