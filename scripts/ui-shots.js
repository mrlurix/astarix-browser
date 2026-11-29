// UI visual QA harness. Launches the real renderer through the dev harness,
// sets viewport sizes, drives real UI states and captures CDP screenshots.
// Usage: node scripts/ui-shots.js before|after
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');

const label = process.argv[2] || 'after';
const root = path.join(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const tmp = 'C:\\Users\\moham\\AppData\\Local\\Temp\\opencode';
const work = fs.mkdtempSync(path.join(fs.existsSync(tmp) ? tmp : os.tmpdir(), 'astarix-ui-'));
const userData = path.join(work, 'profile');
const outDir = path.join(root, 'reports', 'screenshots', label);
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

const article = `<!doctype html><html><head><title>Field Notes on Quiet Interfaces</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:0;background:#f6f5f2;color:#1d1d1b}
header{padding:28px 40px;border-bottom:1px solid #ddd;background:#fff}
h1{font-size:28px;margin:0 0 8px}p{line-height:1.65;max-width:760px;font-size:15px}
main{padding:30px 40px}nav a{color:#3153a8;margin-right:16px}</style></head><body>
<header><nav><a href="/">Home</a><a href="/article?topic=design">Design</a></nav><h1>Field Notes on Quiet Interfaces</h1></header>
<main><article><p>Good desktop tools get out of the way. They keep the document in focus and make every control predictable.</p>
<p>This fixture page is used only for visual QA of the browser chrome. It contains ordinary text and a restrained layout so that alignment and contrast can be judged honestly.</p>
<h2>A second section</h2><p>The browser should stay quiet while the page stays readable. Needle appears here and again below for find-in-page checks.</p></article></main></body></html>`;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/ai/chat/completions')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: {"choices":[{"message":{"content":"ok"}}]}\n\n');
    res.write('data: [DONE]\n\n');
    res.end();
    return;
  }
  if (req.url.startsWith('/fail-auth/')) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"invalid key"}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(article);
});

class Cdp {
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map();
    ws.addEventListener('message', e => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout ' + method)); } }, 15000);
      this.pending.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function shot(cdp, name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(outDir, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('SHOT', label, name);
}

async function captureAiScreens(cdp, theme, w, h, origin) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await evaluate(cdp, `window.Astarix.panels.openPanel('settings');document.querySelector('#settings-nav button[data-target="settings-ai"]').click()`);
  await sleep(350);
  const top = () => evaluate(cdp, `document.getElementById('settings-ai').scrollIntoView({block:'start',behavior:'auto'})`);
  await evaluate(cdp, `document.querySelector('#settings-ai .ai-subnav button[data-ai-tab="ai-general"]').click()`);
  await top(); await sleep(120); await shot(cdp, `${theme}-ai-general-${w}x${h}`);
  await evaluate(cdp, `document.querySelector('#settings-ai .ai-subnav button[data-ai-tab="ai-providers"]').click()`);
  await top(); await sleep(150); await shot(cdp, `${theme}-provider-list-${w}x${h}`);
  await evaluate(cdp, `document.getElementById('ai-add-provider').click()`);
  await top(); await sleep(150); await shot(cdp, `${theme}-add-provider-${w}x${h}`);
  await evaluate(cdp, `document.querySelector('#ai-provider-list button[data-action="edit"]').click()`);
  await top(); await sleep(150); await shot(cdp, `${theme}-edit-provider-${w}x${h}`);
  await evaluate(cdp, `document.getElementById('ai-provider-form').classList.add('hidden')`);
  await evaluate(cdp, `(async()=>{const c=await window.electronAPI.aiProviderList();const btn=[...document.querySelectorAll('#ai-provider-list button[data-action="test"]')].find(b=>b.dataset.id===c.activeId);if(btn)btn.click();return true})()`);
  await waitForVisible(cdp, '#ai-provider-test-result');
  await sleep(700);
  await top(); await shot(cdp, `${theme}-connection-test-${w}x${h}`);
  await evaluate(cdp, `document.querySelector('#settings-ai .ai-subnav button[data-ai-tab="ai-models"]').click()`);
  await top(); await sleep(150); await shot(cdp, `${theme}-models-${w}x${h}`);
}

async function waitForVisible(cdp, selector) {
  for (let i = 0; i < 60; i++) {
    const visible = await evaluate(cdp, `(()=>{const n=document.querySelector(${JSON.stringify(selector)});return !!n && !n.classList.contains('hidden')})()`).catch(() => false);
    if (visible) return true;
    await sleep(100);
  }
  return false;
}

async function main() {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}/article`;
  const port = await freePort();
  const child = spawn(electron, [path.join(root, 'scripts', 'e2e-harness.js'), `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', c => { logs += c; }); child.stderr.on('data', c => { logs += c; });
  let host;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error('Renderer exited: ' + logs.slice(0, 800));
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) {
        host = (await r.json()).find(t => t.type === 'page' && t.url.includes('renderer/index.html'));
        if (host) break;
      }
    } catch (_) {}
    await sleep(150);
  }
  if (!host) throw new Error('No DevTools host: ' + logs.slice(0, 800));
  const ws = new WebSocket(host.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  for (let i = 0; i < 100; i++) {
    if (await evaluate(cdp, '!!window.Astarix?.state && Astarix.state.store.get().tabs.length > 0').catch(() => false)) break;
    await sleep(100);
  }
  await evaluate(cdp, `window.confirm=()=>true; Astarix.state.updateSettings({startup:'newtab',restoreSession:false,adblock:false,httpsOnly:false,keepTabs:false,theme:'dark',perfMode:'off'})`);
  await sleep(700);

  const origin = base.replace(/\/article$/, '');
  await evaluate(cdp, `window.electronAPI.aiConfigure({enabled:true,providerId:'openai-compatible',displayName:'Local fixture',endpoint:${JSON.stringify(origin + '/ai')},model:'mock-model',temperature:0.2,maxTokens:512,timeoutMs:10000,allowLocal:true})`);
  await evaluate(cdp, `window.electronAPI.aiProviderAdd({name:'Second fixture',description:'Visual QA provider',protocol:'openai-compatible',adapterId:'openai-compatible',endpoint:${JSON.stringify(origin + '/ai')},model:'mock-model',modelName:'Mock Model',models:[{id:'mock-model',name:'Mock Model'},{id:'second-model',name:'Second Model'}],capabilities:{streaming:true,temperature:true,maxTokens:true,translation:true,models:true},enabled:true,allowLocal:true})`);

  const sizes = [[1280, 720], [1366, 768], [1920, 1080]];
  for (const [w, h] of sizes) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    await shot(cdp, `dark-ntp-${w}x${h}`);
    await captureAiScreens(cdp, 'dark', w, h, origin);
    await evaluate(cdp, `window.Astarix.panels.closePanel()`);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await evaluate(cdp, `Astarix.state.createTab(); Astarix.state.navigate(${JSON.stringify(base)}, Astarix.state.store.get().activeTabId)`);
  await sleep(1200);
  for (let i = 0; i < 3; i++) { await evaluate(cdp, `Astarix.state.createTab(); Astarix.state.navigate(${JSON.stringify(base + '?tab=' + i)}, Astarix.state.store.get().activeTabId)`); await sleep(250); }
  await shot(cdp, 'dark-tabs-article');
  await evaluate(cdp, `window.electronAPI.aiConfigure({enabled:true,providerId:'openai-compatible',displayName:'Mock Provider',endpoint:'https://api.example.test/v1',model:'mock-model',temperature:0.2,maxTokens:512,timeoutMs:10000,allowLocal:false})`);
  await evaluate(cdp, `(async()=>{if(!window.Astarix.aiPanel){await new Promise(r=>{const s=document.createElement('script');s.src='core/ai-panel.js';s.onload=r;document.head.appendChild(s);});}Astarix.aiPanel.open('ask');})()`);
  await sleep(400); await shot(cdp, 'dark-ai-open-panel');
  await evaluate(cdp, `(()=>{const t=document.getElementById('ai-transcript');t.textContent='';const a=document.createElement('div');a.className='msg user';a.innerHTML='<div class="msg-head"><span>You</span></div><div class="msg-body"></div>';a.querySelector('.msg-body').textContent='What should I know about this page?';const b=document.createElement('div');b.className='msg assistant';b.innerHTML='<div class="msg-head"><span>Astarix</span></div><div class="msg-body"></div>';b.querySelector('.msg-body').textContent='The page argues that desktop tools should keep the document in focus and make every control predictable. It uses a restrained layout so alignment and contrast can be judged honestly.';t.appendChild(a);t.appendChild(b);})()`);
  await sleep(250); await shot(cdp, 'dark-ai-conversation');
  await evaluate(cdp, `document.getElementById('ai-context-toggle').checked=true;document.getElementById('ai-consent').classList.remove('hidden');document.getElementById('ai-consent-provider').textContent='Mock Provider';document.getElementById('ai-consent-host').textContent='api.example.test'`);
  await sleep(200); await shot(cdp, 'dark-ai-consent-dialog');
  await evaluate(cdp, `document.getElementById('ai-consent').classList.add('hidden');Astarix.aiPanel.close();Astarix.panels.openPanel('settings');document.querySelector('#settings-nav button[data-target="settings-ai"]').click()`);
  await sleep(400); await shot(cdp, 'dark-ai-settings');
  await evaluate(cdp, `Astarix.panels.openPanel('settings')`); await sleep(350); await shot(cdp, 'dark-settings');
  await evaluate(cdp, `Astarix.panels.openPanel('downloads')`); await sleep(350); await shot(cdp, 'dark-downloads');
  await evaluate(cdp, `Astarix.panels.openPanel('bookmarks')`); await sleep(350); await shot(cdp, 'dark-bookmarks');
  await evaluate(cdp, `Astarix.panels.openPanel('extensions')`); await sleep(350); await shot(cdp, 'dark-extensions');
  await evaluate(cdp, `Astarix.panels.closePanel(); Astarix.panels.toggleMenu()`); await sleep(300); await shot(cdp, 'dark-menu');
  await evaluate(cdp, `Astarix.panels.closeMenu(); document.dispatchEvent(new KeyboardEvent('keydown',{key:'f',ctrlKey:true,bubbles:true})); Astarix.dom.findInput.value='Needle'; Astarix.dom.findInput.dispatchEvent(new Event('input',{bubbles:true}))`);
  await sleep(500); await shot(cdp, 'dark-find');
  await evaluate(cdp, `Astarix.dom.findInput.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  const reader = await evaluate(cdp, `Astarix.reader.toggle(Astarix.dom.webview,'dark')`);
  await sleep(600); await shot(cdp, 'dark-reader');
  if (reader && reader.active) await evaluate(cdp, `Astarix.dom.webview.executeJavaScript('window.__astarixReader && window.__astarixReader.exit()')`);
  await evaluate(cdp, `Astarix.state.updateSettings({theme:'light'})`); await sleep(500);
  await shot(cdp, 'light-tabs-article');
  await evaluate(cdp, `window.Astarix.panels.closePanel();Astarix.state.createTab()`); await sleep(400);
  for (const [w, h] of sizes) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(300); await shot(cdp, `light-ntp-${w}x${h}`);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await evaluate(cdp, `Astarix.state.closeTab(Astarix.state.store.get().activeTabId)`); await sleep(300);
  await evaluate(cdp, `Astarix.aiPanel.open('ask')`); await sleep(350); await shot(cdp, 'light-ai-open-panel');
  await evaluate(cdp, `window.electronAPI.aiConfigure({enabled:true,providerId:'openai-compatible',displayName:'Mock Provider',endpoint:${JSON.stringify(origin + '/ai')},model:'mock-model',temperature:0.2,maxTokens:512,timeoutMs:10000,allowLocal:true})`);
  await evaluate(cdp, `Astarix.aiPanel.close();Astarix.panels.openPanel('settings');document.querySelector('#settings-nav button[data-target="settings-ai"]').click()`);
  await sleep(400); await shot(cdp, 'light-ai-settings');
  for (const [w, h] of sizes) {
    await captureAiScreens(cdp, 'light', w, h, origin);
    await evaluate(cdp, `window.Astarix.panels.closePanel()`);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await evaluate(cdp, `Astarix.panels.openPanel('settings')`); await sleep(350); await shot(cdp, 'light-settings');
  await evaluate(cdp, `Astarix.panels.closePanel(); Astarix.state.closeOtherTabs(Astarix.state.store.get().tabs[0].id); Astarix.state.closeTab(Astarix.state.store.get().activeTabId)`);
  await sleep(500); await shot(cdp, 'light-empty-state');
  ws.close();
  try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) {}
  child.kill();
  server.close();
  console.log('UI SHOTS DIR:', outDir);
}

main().catch(err => {
  console.error('UI SHOTS FAILED:', err.message);
  try { server.close(); } catch (_) {}
  process.exitCode = 1;
});
