// Independent smoke test of the packaged portable EXE.
// Uses a fresh temporary profile (the real one is backed up/restored), seeds a
// validated session.json pointing at a local server, launches the EXE with no
// debugging or profile switches, and observes the local navigation.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const exe = process.env.ASTARIX_PORTABLE_EXE || path.join(__dirname, '..', 'dist', 'Astarix-Browser-Portable.exe');
const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const userData = path.join(appdata, 'astarix-browser');
const backup = path.join(appdata, 'astarix-browser-task007-backup');
const sessionFile = () => path.join(userData, 'session.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let seen = false;
let moved = false;

async function main() {
  if (!fs.existsSync(exe)) throw new Error('Portable EXE not found: ' + exe);
  if (fs.existsSync(backup)) throw new Error('Backup folder already exists; refusing to overwrite');

  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/portable-check')) seen = true;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>Astarix Portable Check</title><body>Astarix portable smoke test</body>');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/portable-check`;

  if (fs.existsSync(userData)) { fs.renameSync(userData, backup); moved = true; }
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(sessionFile(), JSON.stringify({
    version: 1,
    activeTabId: 1,
    tabCounter: 1,
    tabs: [{ id: 1, url, title: 'Astarix Portable Check', pinned: false }],
  }));

  const child = spawn(exe, [], { cwd: path.dirname(exe), stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk.toString(); });
  child.stderr.on('data', chunk => { logs += chunk.toString(); });
  try {
    const deadline = Date.now() + 25000;
    while (!seen && Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('EXE exited early (' + child.exitCode + '): ' + logs.slice(0, 800));
      await sleep(250);
    }
    if (!seen) throw new Error('EXE did not restore the local session: ' + logs.slice(0, 800));
    console.log('PASS portable EXE restored a validated local session and loaded the page');
  } finally {
    // Electron leaves child processes; kill the whole tree synchronously before
    // touching files, otherwise the profile folder stays locked on Windows.
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) {}
    try { child.kill(); } catch (_) {}
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), sleep(3000)]);
    server.close();
    for (let attempt = 0; attempt < 12 && fs.existsSync(userData); attempt++) {
      try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) { await sleep(400); }
    }
    if (fs.existsSync(userData)) console.error('WARNING: temporary profile could not be removed');
    if (moved && !fs.existsSync(userData)) fs.renameSync(backup, userData);
  }
}

main().catch(err => {
  console.error('PORTABLE CHECK FAILED:', err.message);
  process.exitCode = 1;
});
