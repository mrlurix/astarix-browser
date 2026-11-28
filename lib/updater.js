// ─────────────────────────────────────────────────────────────
// Official GitHub release checker. Read-only, size-limited and
// timeout-bound. It never downloads or executes an installer.
// ─────────────────────────────────────────────────────────────

const https = require('https');
const { validateReleaseUrl } = require('./validation');

const REPO = 'mrlurix/astarix-browser';
const ENDPOINT = 'https://api.github.com/repos/' + REPO + '/releases/latest';
const MAX_BYTES = 1024 * 1024;

function requestJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Astarix-Browser-Update-Check',
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    }, res => {
      if (res.statusCode === 403 || res.statusCode === 429) {
        res.resume();
        return reject(new Error('GitHub rate limit reached. Try again later.'));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('GitHub update check failed (HTTP ' + res.statusCode + ')'));
      }
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) { req.destroy(new Error('Release metadata is too large')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (_) { reject(new Error('GitHub returned invalid release metadata')); }
      });
      res.on('error', reject);
    });
    req.on('error', err => reject(new Error(err.message === 'timeout' ? 'Update check timed out' : 'Could not reach GitHub')));
    req.setTimeout(12000, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

function parseVersion(value) {
  const m = String(value || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease: m[4] || '' };
}

function isNewer(current, latest) {
  const a = parseVersion(current);
  const b = parseVersion(latest);
  if (!a || !b) return false;
  if (a.major !== b.major) return b.major > a.major;
  if (a.minor !== b.minor) return b.minor > a.minor;
  if (a.patch !== b.patch) return b.patch > a.patch;
  if (a.prerelease === b.prerelease) return false;
  if (!a.prerelease) return false;
  if (!b.prerelease) return true;
  return a.prerelease.localeCompare(b.prerelease, undefined, { numeric: true }) < 0;
}

function cleanNotes(value) {
  return String(value || '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 6000);
}

async function check() {
  const data = await requestJson(ENDPOINT);
  if (!data || typeof data !== 'object' || data.draft === true || data.prerelease === true) {
    return { ok: false, error: 'No stable release is currently published' };
  }
  if (typeof data.tag_name !== 'string' || !parseVersion(data.tag_name)) {
    return { ok: false, error: 'GitHub returned an invalid release tag' };
  }
  const url = validateReleaseUrl(data.html_url) ||
    ('https://github.com/' + REPO + '/releases/tag/' + data.tag_name);
  return {
    ok: true,
    tag: data.tag_name.slice(0, 60),
    url,
    notes: cleanNotes(data.body),
    publishedAt: typeof data.published_at === 'string' ? data.published_at.slice(0, 40) : '',
  };
}

module.exports = { check, parseVersion, isNewer, cleanNotes, REPO, ENDPOINT };
