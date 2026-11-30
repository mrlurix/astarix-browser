const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
let electron = {};
try { electron = require('electron'); } catch (_) { electron = {}; }
const { app, shell } = electron;
const validation = require('./validation');
const updater = require('./updater');

const MAX_META = 1024 * 1024;
const MAX_ASSET = 200 * 1024 * 1024;
const MAX_SHA = 64 * 1024;

function fetchBuffer(url, { maxBytes = MAX_META, timeoutMs = 20000, onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Astarix-Browser-Updater',
        Accept: 'application/octet-stream,application/vnd.github+json,*/*',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    }, res => {
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        if (!/^https:\/\/([a-z0-9.-]+\.)?github\.com\//i.test(next) && !/^https:\/\/objects\.githubusercontent\.com\//i.test(next) && !/^https:\/\/github-releases\.githubusercontent\.com\//i.test(next)) {
          return reject(new Error('Redirected to an untrusted host'));
        }
        return resolve(fetchBuffer(next, { maxBytes, timeoutMs, onProgress, signal }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const total = Number(res.headers['content-length']) || 0;
      if (total > maxBytes) { res.resume(); return reject(new Error('Download is too large')); }
      const chunks = [];
      let received = 0;
      res.on('data', chunk => {
        received += chunk.length;
        if (received > maxBytes) { req.destroy(new Error('Download exceeded size limit')); return; }
        chunks.push(chunk);
        if (onProgress) onProgress({ received, total: total || received });
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', err => reject(new Error(err.message === 'timeout' ? 'Download timed out' : err.message || 'Download failed')));
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    if (signal) {
      if (signal.aborted) { req.destroy(new Error('cancelled')); return; }
      signal.addEventListener('abort', () => req.destroy(new Error('cancelled')), { once: true });
    }
    req.end();
  });
}

function parseSha256(text) {
  const m = String(text || '').match(/\b([a-fA-F0-9]{64})\b/);
  return m ? m[1].toUpperCase() : '';
}

async function verifyAuthenticode(filePath) {
  if (process.platform !== 'win32') return { ok: true, status: 'unsupported-platform' };
  return new Promise(resolve => {
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$s=(Get-AuthenticodeSignature -LiteralPath $env:ASTARIX_UPDATE_FILE).Status; Write-Output $s"], {
      env: Object.assign({}, process.env, { ASTARIX_UPDATE_FILE: filePath }),
      windowsHide: true,
    });
    let out = '';
    ps.stdout.on('data', d => out += d.toString());
    ps.on('error', () => resolve({ ok: false, status: 'unavailable' }));
    ps.on('close', () => {
      const status = String(out || '').trim();
      if (!status) return resolve({ ok: false, status: 'unknown' });
      // Valid/NotSigned/etc - NotSigned is common for unsigned portable builds; we do not block on absence,
      // but we block on invalid/tampered signatures.
      if (status === 'Valid') return resolve({ ok: true, status: 'Valid' });
      if (status === 'NotSigned') return resolve({ ok: true, status: 'NotSigned' });
      return resolve({ ok: false, status });
    });
  });
}

class UpdateManager {
  constructor() {
    this.current = null;
    this.abortController = null;
  }

  async check() {
    const info = await updater.check();
    if (!info.ok) return info;
    const data = await fetchJson(updater.ENDPOINT);
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const portable = assets.find(a => /Astarix-Browser-Portable\.exe$/i.test(String(a.name || '')));
    const shaAsset = assets.find(a => /sha256/i.test(String(a.name || '')) && /\.(txt|sha256|sum)$/i.test(String(a.name || '')));
    const current = app.getVersion();
    return Object.assign({}, info, {
      current,
      updateAvailable: updater.isNewer(current, info.tag),
      asset: portable ? { name: String(portable.name).slice(0, 120), url: String(portable.browser_download_url || ''), size: Number(portable.size) || 0 } : null,
      shaAsset: shaAsset ? { name: String(shaAsset.name).slice(0, 120), url: String(shaAsset.browser_download_url || '') } : null,
      releaseId: Number(data.id) || 0,
    });
  }

  async download(info, onProgress) {
    if (this.abortController) throw new Error('Another update operation is in progress');
    if (!info || !info.asset || !info.asset.url) throw new Error('No portable update asset found in the release');
    if (!/^https:\/\/github\.com\//.test(info.asset.url) && !/^https:\/\/objects\.githubusercontent\.com\//.test(info.asset.url) && !/^https:\/\/github-releases\.githubusercontent\.com\//.test(info.asset.url)) {
      throw new Error('Untrusted update asset URL');
    }
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    const dir = path.join(app.getPath('temp'), 'astarix-update');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'Astarix-Browser-Portable.exe');
    const part = target + '.part';
    try {
      if (fs.existsSync(part)) fs.unlinkSync(part);
      const buf = await fetchBuffer(info.asset.url, { maxBytes: MAX_ASSET, timeoutMs: 120000, onProgress, signal });
      fs.writeFileSync(part, buf);
      const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();

      let expectedSha = '';
      if (info.shaAsset && info.shaAsset.url) {
        const shaBuf = await fetchBuffer(info.shaAsset.url, { maxBytes: MAX_SHA, timeoutMs: 20000, signal });
        expectedSha = parseSha256(shaBuf.toString('utf8'));
      }
      if (!expectedSha) {
        // Fallback: look in release notes/body if a SHA256 is published there.
        expectedSha = parseSha256(info.notes || '');
      }
      if (!expectedSha) {
        try { fs.unlinkSync(part); } catch (_) {}
        throw new Error('Release SHA-256 not found. Refusing to install an unverified update.');
      }
      if (actualSha !== expectedSha) {
        try { fs.unlinkSync(part); } catch (_) {}
        throw new Error('SHA-256 verification failed. Update file was not installed.');
      }

      fs.renameSync(part, target);
      const sig = await verifyAuthenticode(target);
      if (!sig.ok) {
        try { fs.unlinkSync(target); } catch (_) {}
        throw new Error('Digital signature verification failed: ' + sig.status);
      }

      this.current = { file: target, sha256: actualSha, expectedSha, signature: sig.status, version: info.tag };
      return { ok: true, file: target, sha256: actualSha, signature: sig.status };
    } catch (err) {
      try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch (_) {}
      if (String(err.message).includes('cancelled')) return { cancelled: true };
      throw err;
    } finally {
      this.abortController = null;
    }
  }

  cancel() {
    if (this.abortController) { try { this.abortController.abort(); } catch (_) {} return true; }
    return false;
  }

  async apply() {
    if (!this.current || !this.current.file || !fs.existsSync(this.current.file)) throw new Error('No verified update is ready');
    const newExe = this.current.file;
    const currentExe = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
    if (!currentExe || !fs.existsSync(currentExe)) throw new Error('Current executable path not found');
    const dir = path.dirname(currentExe);
    const staged = path.join(dir, path.basename(currentExe, '.exe') + '.new.exe');
    fs.copyFileSync(newExe, staged);
    const backup = currentExe + '.bak';
    const helper = path.join(app.getPath('temp'), 'astarix-apply-update.ps1');
    const script = [
      'param($Old,$New,$Backup,$Pid)',
      '$ErrorActionPreference = "Stop"',
      'try { Wait-Process -Id $Pid -ErrorAction SilentlyContinue -Timeout 120 } catch {}',
      'Start-Sleep -Milliseconds 800',
      'if (Test-Path $Backup) { Remove-Item -Force $Backup -ErrorAction SilentlyContinue }',
      '$replaced = $false',
      'try {',
      '  Move-Item -LiteralPath $Old -Destination $Backup -Force',
      '  Move-Item -LiteralPath $New -Destination $Old -Force',
      '  $replaced = $true',
      '  Start-Process -FilePath $Old',
      '} catch {',
      '  if ($replaced -and (Test-Path $Backup) -and -not (Test-Path $Old)) { Move-Item -LiteralPath $Backup -Destination $Old -Force }',
      '  if (-not $replaced -and (Test-Path $Backup) -and -not (Test-Path $Old)) { Move-Item -LiteralPath $Backup -Destination $Old -Force }',
      '  throw',
      '}',
    ].join('\n');
    fs.writeFileSync(helper, script, 'utf8');
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper, currentExe, staged, backup, String(process.pid)], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    setTimeout(() => app.quit(), 400);
    return { ok: true, restarting: true };
  }
}

async function fetchJson(url) {
  const buf = await fetchBuffer(url, { maxBytes: MAX_META, timeoutMs: 12000 });
  return JSON.parse(buf.toString('utf8'));
}

module.exports = { UpdateManager, parseSha256, verifyAuthenticode };