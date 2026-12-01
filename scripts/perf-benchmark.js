const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const preferredTmp = 'C:\\Users\\moham\\AppData\\Local\\Temp\\opencode';
const tempRoot = fs.existsSync(preferredTmp) ? preferredTmp : os.tmpdir();
const work = fs.mkdtempSync(path.join(tempRoot, 'astarix-perf-'));
const userData = path.join(work, 'profile');
const outputDir = path.join(work, 'output');
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function waitFor(fn, timeout = 20000, label = 'condition') {
  const start = Date.now(); let last;
  while (Date.now() - start < timeout) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await sleep(200);
  }
  throw new Error('Timed out waiting for ' + label + (last ? ': ' + last.message : ''));
}

class Cdp {
  constructor(ws) { this.ws = ws; this.seq = 0; this.pending = new Map(); ws.addEventListener('message', event => {
    const m = JSON.parse(event.data); if (m.id) { const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } }); }
  static async connect(url) { const ws = new WebSocket(url); await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); }); return new Cdp(ws); }
  send(method, params = {}) { const id = ++this.seq; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => { const t = setTimeout(() => { this.pending.delete(id); rej(new Error('CDP timeout ' + method)); }, 20000); this.pending.set(id, { resolve: v => { clearTimeout(t); res(v); }, reject: e => { clearTimeout(t); rej(e); } }); }); }
  close() { try { this.ws.close(); } catch {} }
}
async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'eval failed');
  return r.result?.value;
}
async function freePort() { return await new Promise((resolve, reject) => { const net = require('node:net'); const p = net.createServer(); p.listen(0, '127.0.0.1', () => { const port = p.address().port; p.close(() => resolve(port)); }); p.on('error', reject); }); }

async function launch() {
  const port = await freePort();
  const child = spawn(electron, [path.join(root, 'scripts', 'e2e-harness.js'), `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ASTARIX_E2E_OUTPUT: outputDir }
  });
  let logs = ''; child.stdout.on('data', d => logs += d); child.stderr.on('data', d => logs += d);
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  const cdp = await waitFor(async () => {
    try {
      const m = logs.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/); const p = m ? Number(m[1]) : port;
      const list = await (await fetch(`http://127.0.0.1:${p}/json/list`)).json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!page) return null;
      const c = await Cdp.connect(page.webSocketDebuggerUrl); await c.send('Runtime.enable'); return c;
    } catch { return null; }
  }, 25000, 'cdp');
  await waitFor(() => evaluate(cdp, '!!window.Astarix?.state && window.Astarix.state.store.get().tabs.length > 0'), 25000, 'boot');
  return { child, cdp, logs: () => logs, exited };
}

async function sampleMetrics(cdp, samples = 5, intervalMs = 1000) {
  const out = [];
  for (let i = 0; i < samples; i++) {
    const m = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    out.push(m);
    if (i < samples - 1) await sleep(intervalMs);
  }
  const nums = (k) => out.map(x => Number(x[k]) || 0);
  const avg = (arr) => arr.reduce((a, b) => a + b, 0) / (arr.length || 1);
  const round = (n) => Math.round(n * 10) / 10;
  return {
    samples: out,
    averageCPU: round(avg(nums('cpuPercent'))),
    peakCPU: round(Math.max(...nums('cpuPercent'))),
    averageRAM: round(avg(nums('memoryMB'))),
    peakRAM: round(Math.max(...nums('memoryMB'))),
    processes: out[out.length - 1]?.processes,
  };
}

async function measureSwitchLatency(cdp, rounds = 5) {
  const ids = await evaluate(cdp, 'Astarix.state.store.get().tabs.map(t=>t.id)');
  if (ids.length < 2) return { rounds: 0, avgMs: 0, maxMs: 0 };
  const times = [];
  for (let i = 0; i < rounds; i++) {
    const target = ids[i % ids.length];
    const t0 = Date.now();
    await evaluate(cdp, `Astarix.state.activateTab(${target})`);
    await waitFor(() => evaluate(cdp, `Astarix.state.store.get().activeTabId === ${target}`), 10000, 'tab switch');
    times.push(Date.now() - t0);
  }
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return { rounds, avgMs: Math.round(avg), maxMs: Math.max(...times), samplesMs: times };
}

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url === '/media') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><title>Media</title><video id="v" autoplay muted loop playsinline><source src="data:video/mp4;base64,AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQ==" type="video/mp4"></video><script>document.getElementById("v").play().catch(()=>{});</script>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><title>Perf ${req.url}</title><body><h1>Perf</h1><p>${String(req.url)}</p><script>setInterval(()=>{document.title='Perf '+Date.now()},5000)</script></body>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;

  const sess = await launch();
  const { cdp, child } = sess;
  const results = { timestamp: new Date().toISOString(), scenarios: {}, errors: [] };
  const safe = async (name, fn) => { try { console.log('SCENARIO', name); results.scenarios[name] = await fn(); console.log('OK', name); } catch (e) { console.error('ERR', name, e.message); results.errors.push({ scenario: name, error: e.message }); } };
  try {
    await evaluate(cdp, `Astarix.state.updateSettings({startup:'newtab',restoreSession:false,adblock:true,httpsOnly:false,darkSites:false,keepTabs:false,theme:'dark',perfMode:'off'})`);
    await sleep(1500);

    await safe('oneActiveTab', async () => {
      await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/one')}, Astarix.state.store.get().activeTabId)`);
      await waitFor(() => evaluate(cdp, 'Astarix.state.currentTab()?.url?.includes("/one")'), 15000, 'nav one');
      await sleep(1500);
      const m = await sampleMetrics(cdp, 6, 1000); m.tabSwitchLatency = await measureSwitchLatency(cdp, 3); return m;
    });

    await safe('fiveTabs', async () => {
      for (let i = 2; i <= 5; i++) { await evaluate(cdp, 'Astarix.state.createTab()'); await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/t' + i)}, Astarix.state.store.get().activeTabId)`); await sleep(300); }
      await sleep(2500);
      const m = await sampleMetrics(cdp, 6, 1000); m.tabSwitchLatency = await measureSwitchLatency(cdp, 5); return m;
    });

    await safe('tenTabs', async () => {
      for (let i = 6; i <= 10; i++) { await evaluate(cdp, 'Astarix.state.createTab()'); await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/t' + i)}, Astarix.state.store.get().activeTabId)`); await sleep(300); }
      await sleep(3000);
      const m = await sampleMetrics(cdp, 6, 1000); m.tabSwitchLatency = await measureSwitchLatency(cdp, 5); return m;
    });

    await safe('twentyTabs', async () => {
      for (let i = 11; i <= 20; i++) { await evaluate(cdp, 'Astarix.state.createTab()'); await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/t' + i)}, Astarix.state.store.get().activeTabId)`); await sleep(250); }
      await sleep(4000);
      const m = await sampleMetrics(cdp, 6, 1000); m.tabSwitchLatency = await measureSwitchLatency(cdp, 5); return m;
    });

    await safe('backgroundIdle', async () => { await sleep(5000); return await sampleMetrics(cdp, 8, 1500); });

    await safe('activeNavigation', async () => {
      const navCpu = []; const navTimes = [];
      for (let i = 0; i < 5; i++) {
        const t0 = Date.now();
        await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/nav' + i)}, Astarix.state.store.get().activeTabId)`);
        await waitFor(() => evaluate(cdp, `Astarix.state.currentTab()?.url?.includes('/nav${i}')`), 15000, 'nav ' + i);
        navTimes.push(Date.now() - t0);
        const m = await evaluate(cdp, 'window.electronAPI.performanceMetrics()'); navCpu.push(m);
        await sleep(300);
      }
      return { navTimesMs: navTimes, avgNavMs: Math.round(navTimes.reduce((a,b)=>a+b,0)/navTimes.length), samples: navCpu, averageCPU: Math.round(navCpu.reduce((a,b)=>a+(Number(b.cpuPercent)||0),0)/navCpu.length*10)/10, peakCPU: Math.round(Math.max(...navCpu.map(x=>Number(x.cpuPercent)||0))*10)/10, averageRAM: Math.round(navCpu.reduce((a,b)=>a+(Number(b.memoryMB)||0),0)/navCpu.length*10)/10, peakRAM: Math.round(Math.max(...navCpu.map(x=>Number(x.memoryMB)||0))*10)/10 };
    });

    await safe('mediaPlayback', async () => {
      await evaluate(cdp, 'Astarix.state.createTab()');
      await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/media')}, Astarix.state.store.get().activeTabId)`);
      await sleep(3000);
      const m = await sampleMetrics(cdp, 6, 1000);
      m.note = 'Best-effort local media fixture; actual video decode depends on environment codecs.';
      return m;
    });

    await safe('longRunning', async () => sampleMetrics(cdp, 10, 2000));

  } finally {
    try { await evaluate(cdp, 'window.electronAPI.close()'); } catch {}
    await Promise.race([sess.exited, sleep(5000)]);
    try { child.kill(); } catch {}
    server.close();
  }

  const outPath = path.join(root, 'reports', 'task-015', 'performance-baseline.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
  console.log('PERF_BASELINE_WRITTEN=' + outPath);
  console.log(JSON.stringify({ errors: results.errors, keys: Object.keys(results.scenarios) }));
}

main().catch(e => { console.error(e); process.exit(1); });