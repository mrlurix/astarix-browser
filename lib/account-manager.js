const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
let electron = {};
try { electron = require('electron'); } catch (_) { electron = {}; }
const { shell, safeStorage } = electron;

const ACCOUNT_FILE = 'account.enc';
const ACCOUNT_META = 'account.meta.json';

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sha256(input) {
  return crypto.createHash('sha256').update(input).digest();
}

function randomId(bytes = 32) { return b64url(crypto.randomBytes(bytes)); }

function sanitizeText(value, max = 200) {
  return String(value == null ? '' : value).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max);
}

function readOAuthConfigFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const cfg = JSON.parse(raw);
    const clientId = sanitizeText(cfg && (cfg.googleClientId || cfg.clientId), 300);
    return { ok: true, clientId };
  } catch (err) {
    return { ok: false, error: err && err.code === 'ENOENT' ? 'missing' : 'invalid' };
  }
}

function resolveGoogleOAuthConfig({ env = process.env, userDataDir = '', portableDir = '', exeDir = '' } = {}) {
  const envClient = sanitizeText(env && env.ASTARIX_GOOGLE_CLIENT_ID, 300);
  if (envClient) {
    return { configured: true, clientId: envClient, source: 'env', configPath: '' };
  }
  const candidates = [];
  if (userDataDir) candidates.push({ source: 'userData', file: path.join(userDataDir, 'oauth-config.json') });
  const portable = portableDir || sanitizeText(env && env.PORTABLE_EXECUTABLE_DIR, 500);
  if (portable) candidates.push({ source: 'portableDir', file: path.join(portable, 'oauth-config.json') });
  if (exeDir) candidates.push({ source: 'exeDir', file: path.join(exeDir, 'oauth-config.json') });
  for (const c of candidates) {
    const r = readOAuthConfigFile(c.file);
    if (r.ok && r.clientId) return { configured: true, clientId: r.clientId, source: c.source, configPath: c.file };
  }
  const checked = candidates.map(c => c.file).filter(Boolean);
  return {
    configured: false,
    clientId: '',
    source: '',
    configPath: checked[0] || '',
    checkedPaths: checked,
  };
}

class AccountManager {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.file = path.join(userDataDir, ACCOUNT_FILE);
    this.metaFile = path.join(userDataDir, ACCOUNT_META);
    this.state = this.load();
    this.pending = null;
  }

  load() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return { signedIn: false, provider: '', profile: null, tokens: null, unavailable: 'Secure storage unavailable' };
      if (!fs.existsSync(this.file)) return { signedIn: false, provider: '', profile: null, tokens: null };
      const enc = fs.readFileSync(this.file);
      const json = JSON.parse(safeStorage.decryptString(enc));
      if (!json || typeof json !== 'object') return { signedIn: false, provider: '', profile: null, tokens: null };
      return {
        signedIn: !!json.signedIn,
        provider: sanitizeText(json.provider, 40),
        profile: json.profile && typeof json.profile === 'object' ? {
          name: sanitizeText(json.profile.name, 120),
          email: sanitizeText(json.profile.email, 200),
          picture: sanitizeText(json.profile.picture, 500),
          sub: sanitizeText(json.profile.sub, 200),
        } : null,
        tokens: json.tokens && typeof json.tokens === 'object' ? json.tokens : null,
      };
    } catch (_) {
      return { signedIn: false, provider: '', profile: null, tokens: null };
    }
  }

  save() {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage unavailable');
    const tmp = this.file + '.tmp';
    const data = Buffer.from(JSON.stringify(this.state), 'utf8');
    const enc = safeStorage.encryptString(data.toString('utf8'));
    fs.writeFileSync(tmp, enc);
    fs.renameSync(tmp, this.file);
    try { fs.chmodSync(this.file, 0o600); } catch (_) {}
  }

  publicState() {
    const cfg = this.getConfig();
    const configurationMessage = cfg.configured ? '' : 'Google sign-in is not configured. Set ASTARIX_GOOGLE_CLIENT_ID or create oauth-config.json with googleClientId. ورود گوگل پیکربندی نشده است: متغیر ASTARIX_GOOGLE_CLIENT_ID را تنظیم کنید یا فایل oauth-config.json شامل googleClientId بسازید. No password is collected.';
    return {
      signedIn: !!this.state.signedIn,
      provider: this.state.provider || '',
      profile: this.state.profile ? {
        name: this.state.profile.name || '',
        email: this.state.profile.email || '',
        picture: this.state.profile.picture || '',
      } : null,
      hasTokens: !!(this.state.tokens && (this.state.tokens.access_token || this.state.tokens.refresh_token)),
      unavailable: this.state.unavailable || '',
      configured: !!cfg.configured,
      configurationRequired: !cfg.configured,
      configSource: cfg.source || '',
      configPath: cfg.configPath || '',
      configurationMessage,
    };
  }

  getConfig() {
    // Official OAuth client configuration. No secret for desktop PKCE flow.
    // Client ID can be provided via env var or oauth-config.json in predictable locations.
    const resolved = resolveGoogleOAuthConfig({
      env: process.env,
      userDataDir: this.userDataDir,
      portableDir: process.env.PORTABLE_EXECUTABLE_DIR || '',
      exeDir: path.dirname(process.execPath || ''),
    });
    return {
      provider: 'google',
      clientId: resolved.clientId,
      configured: resolved.configured,
      source: resolved.source,
      configPath: resolved.configPath || '',
      checkedPaths: resolved.checkedPaths || [],
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
      scope: 'openid email profile',
      redirectHost: '127.0.0.1',
    };
  }

  async signInGoogle() {
    if (this.pending) throw new Error('Sign-in already in progress');
    const cfg = this.getConfig();
    if (!cfg.clientId) {
      throw new Error('Google sign-in is not configured. Set ASTARIX_GOOGLE_CLIENT_ID or create oauth-config.json with googleClientId. ورود گوگل پیکربندی نشده است. No password is collected.');
    }
    const verifier = randomId(48);
    const challenge = b64url(sha256(verifier));
    const state = randomId(24);
    const server = http.createServer();
    const code = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { cleanup(); reject(new Error('Sign-in timed out')); }, 180000);
      const cleanup = () => { clearTimeout(timeout); try { server.close(); } catch (_) {} this.pending = null; };
      server.on('error', err => { cleanup(); reject(err); });
      server.listen(0, cfg.redirectHost, async () => {
        const port = server.address().port;
        const redirectUri = `http://${cfg.redirectHost}:${port}/callback`;
        this.pending = { state, verifier, redirectUri };
        const params = new URLSearchParams({
          client_id: cfg.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: cfg.scope,
          state,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          access_type: 'offline',
          prompt: 'consent',
        });
        const url = cfg.authUrl + '?' + params.toString();
        server.on('request', (req, res) => {
          try {
            const u = new URL(req.url, redirectUri);
            if (u.pathname !== '/callback') { res.writeHead(404); res.end('Not found'); return; }
            const err = u.searchParams.get('error');
            const returnedState = u.searchParams.get('state');
            const authCode = u.searchParams.get('code');
            if (returnedState !== state) { res.writeHead(400); res.end('Invalid state'); cleanup(); reject(new Error('Invalid OAuth state')); return; }
            if (err) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h2>Sign-in cancelled</h2><p>You can close this window.</p>'); cleanup(); reject(new Error('Sign-in cancelled')); return; }
            if (!authCode) { res.writeHead(400); res.end('Missing code'); cleanup(); reject(new Error('Missing authorization code')); return; }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<h2>Sign-in complete</h2><p>You can return to Astarix Browser.</p>');
            cleanup();
            resolve({ code: authCode, redirectUri });
          } catch (e) { cleanup(); reject(e); }
        });
        try { await shell.openExternal(url); } catch (e) { cleanup(); reject(new Error('Could not open browser for sign-in')); }
      });
    });

    const tokenBody = new URLSearchParams({
      client_id: cfg.clientId,
      code: code.code,
      code_verifier: verifier,
      redirect_uri: code.redirectUri,
      grant_type: 'authorization_code',
    });
    const tokenRes = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString(),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok) throw new Error(sanitizeText(tokenJson.error_description || tokenJson.error || 'Token exchange failed', 200));
    const accessToken = sanitizeText(tokenJson.access_token, 4096);
    if (!accessToken) throw new Error('Missing access token');

    let profile = null;
    try {
      const uiRes = await fetch(cfg.userInfoUrl, { headers: { Authorization: 'Bearer ' + accessToken } });
      const ui = await uiRes.json().catch(() => ({}));
      if (uiRes.ok && ui && typeof ui === 'object') {
        profile = {
          name: sanitizeText(ui.name, 120),
          email: sanitizeText(ui.email, 200),
          picture: sanitizeText(ui.picture, 500),
          sub: sanitizeText(ui.sub, 200),
        };
      }
    } catch (_) {}

    this.state = {
      signedIn: true,
      provider: 'google',
      profile,
      tokens: {
        access_token: accessToken,
        refresh_token: sanitizeText(tokenJson.refresh_token, 4096),
        id_token: sanitizeText(tokenJson.id_token, 8192),
        token_type: sanitizeText(tokenJson.token_type, 40),
        scope: sanitizeText(tokenJson.scope, 300),
        expires_at: Date.now() + (Math.max(0, Number(tokenJson.expires_in) || 0) * 1000),
      },
    };
    this.save();
    return this.publicState();
  }

  async signOut() {
    const token = this.state && this.state.tokens ? this.state.tokens.access_token : '';
    this.state = { signedIn: false, provider: '', profile: null, tokens: null };
    this.pending = null;
    try { if (fs.existsSync(this.file)) fs.unlinkSync(this.file); } catch (_) {}
    if (token) {
      try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString() }); } catch (_) {}
    }
    return this.publicState();
  }
}

module.exports = { AccountManager, resolveGoogleOAuthConfig, readOAuthConfigFile };
