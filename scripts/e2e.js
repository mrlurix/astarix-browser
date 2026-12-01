const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');
const rendererErrors = [];

const root = path.join(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const preferredTmp = 'C:\\Users\\moham\\AppData\\Local\\Temp\\opencode';
const tempRoot = fs.existsSync(preferredTmp) ? preferredTmp : os.tmpdir();
const work = fs.mkdtempSync(path.join(tempRoot, 'astarix-e2e-'));
const userData = path.join(work, 'profile');
const outputDir = path.join(work, 'output');
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

function makePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    '<< /Length 58 >>\nstream\nBT /F1 18 Tf 72 720 Td (Astarix PDF page 1) Tj ET\nendstream',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    '<< /Length 58 >>\nstream\nBT /F1 18 Tf 72 720 Td (Astarix PDF page 2) Tj ET\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

const article = `<!doctype html><html><head><title>Reader Test Article</title></head><body>
<nav><a href="/">Home</a></nav><main><article><h1>A Genuine Test Article</h1>
<p>This is the first meaningful paragraph with enough text for the reader extractor. It contains ordinary words and a useful link.</p>
<p>This is the second meaningful paragraph. Needle appears here, and the article has enough content to be extracted safely.</p>
<h2>Important details</h2><p>Needle appears again in a third paragraph so find-in-page has multiple matches to report.</p>
<ul><li>First meaningful list item</li><li>Second meaningful list item</li></ul>
<figure><img src="/pixel.svg" alt="A meaningful test image"><figcaption>Test caption</figcaption></figure>
<script src="http://doubleclick.net/test/ad.js"></script></article></main></body></html>`;
const findPage = `<!doctype html><html><head><title>Find Test</title></head><body><article><p>Needle one in a long paragraph with enough words for the page.</p><p>Needle two in another paragraph with enough words.</p><p>Needle three in the final paragraph with enough words.</p></article></body></html>`;
const bookmarkFixture = path.join(work, 'bookmarks.html');
fs.writeFileSync(bookmarkFixture, '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Imported Folder</H3><DL><p><DT><A HREF="https://example.com/imported">Imported &amp; Safe</A></DL><p></DL><p>');

const requests = [];
const server = http.createServer((req, res) => {
  requests.push(req.url);
  if (req.url.startsWith('/article')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(article); return; }
  if (req.url.startsWith('/find')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(findPage); return; }
  if (req.url === '/pixel.svg') { res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="purple"/></svg>'); return; }
  if (req.url === '/download') { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="test-download.bin"' }); res.end(Buffer.alloc(128 * 1024, 7)); return; }
  if (req.url === '/slow') {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="slow-download.bin"' });
    let sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed) { clearInterval(timer); return; }
      res.write(Buffer.alloc(512 * 1024, sent++ & 255));
      if (sent >= 12) { clearInterval(timer); res.end(); }
    }, 350);
    req.on('close', () => clearInterval(timer));
    return;
  }
  if (req.url === '/test.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); res.end(makePdf()); return; }
  if (req.url.startsWith('/ai/') && !req.url.startsWith('/ai/models')) {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      let payload = {};
      try { payload = JSON.parse(body); } catch (_) {}
      const userText = (payload.messages || []).filter(m => m.role === 'user').map(m => m.content).join(' ');
      const reply = 'Mock assistant reply to: ' + userText.slice(0, 120);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'close' });
      const parts = reply.match(/[\s\S]{1,12}/g) || [reply];
      let index = 0;
      const timer = setInterval(() => {
        if (res.destroyed) { clearInterval(timer); return; }
        if (index >= parts.length) {
          clearInterval(timer);
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: parts[index++] } }] }) + '\n\n');
      }, 8);
      res.on('close', () => clearInterval(timer));
    });
    return;
  }
  if (req.url.startsWith('/ai/models') || req.url.startsWith('/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'mock-model', name: 'Mock Model' }, { id: 'second-model' }] }));
    return;
  }
  if (req.url.startsWith('/fail-auth/')) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"invalid key sk-should-never-leak"}'); return; }
  if (req.url.startsWith('/fail-rate/')) { res.writeHead(429, { 'Content-Type': 'application/json' }); res.end('{"error":"slow down"}'); return; }
  if (req.url.startsWith('/fail-model/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"unknown model"}'); return; }
  res.writeHead(404); res.end('not found');
});

function listen() {
  return new Promise((resolve, reject) => {
    server.once('error', err => reject(err || new Error('HTTP server listen failed')));
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
async function waitFor(fn, timeout = 15000, label = 'condition') {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (err) { last = err; }
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + label + (last ? ': ' + last.message : ''));
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } else {
        for (const fn of this.listeners.get(message.method) || []) fn(message.params || {});
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new Cdp(ws);
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        const detail = method === 'Runtime.evaluate' ? ' expr=' + String(params.expression || '').slice(0, 120) : '';
        reject(new Error('CDP command timed out: ' + method + detail));
      }, 15000);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: err => { clearTimeout(timer); reject(err); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() { this.ws.close(); }
}

async function launch(label) {
  const port = await freePort();
  const child = spawn(electron, [
    path.join(root, 'scripts', 'e2e-harness.js'),
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userData}`,
  ], {
    cwd: root,
    env: {
      ...process.env,
      ASTARIX_E2E_OUTPUT: outputDir,
      ASTARIX_E2E_BOOKMARK_FILE: bookmarkFixture,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk.toString(); });
  child.stderr.on('data', chunk => { logs += chunk.toString(); });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  const deadline = Date.now() + 20000;
  let targets;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(label + ' exited early:\n' + logs);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        targets = await response.json();
        const host = targets.find(target => target.type === 'page' && target.url.includes('renderer/index.html'));
        if (host) break;
      }
    } catch (_) {}
    await sleep(150);
  }
  if (!targets) { child.kill(); throw new Error(label + ' DevTools endpoint did not start:\n' + logs); }
  const host = targets.find(target => target.type === 'page' && target.url.includes('renderer/index.html'));
  const cdp = await Cdp.connect(host.webSocketDebuggerUrl);
  const pageErrors = [];
  cdp.on('Runtime.exceptionThrown', params => rendererErrors.push(params.exceptionDetails && params.exceptionDetails.text || 'Unknown renderer exception'));
  cdp.on('Runtime.consoleAPICalled', params => {
    if (params.type === 'error') rendererErrors.push((params.args || []).map(arg => arg.value || arg.description).join(' '));
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await waitFor(() => evaluate(cdp, '!!window.Astarix?.state && window.Astarix.state.store.get().tabs.length > 0'), 20000, label + ' renderer boot');
  return { child, cdp, port, logs: () => logs, pageErrors, exited };
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    const text = result.exceptionDetails.exception && result.exceptionDetails.exception.description || result.exceptionDetails.text;
    throw new Error(text);
  }
  return result.result.value;
}
async function guest(cdp, expression) {
  return evaluate(cdp, `window.Astarix.dom.webview.executeJavaScript(${JSON.stringify(expression)})`);
}

async function main() {
  console.log('E2E workdir:', work);
  await listen();
  console.log('E2E server listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const results = { checks: [], performance: {}, warnings: [] };
  const check = (name, value = true) => { assert.ok(value, name); results.checks.push(name); console.log('PASS', name); };
  let session = await launch('first launch');
  console.log('E2E first launch ready');
  let cdp = session.cdp;
  try {
    await evaluate(cdp, `window.confirm = () => true; window.Astarix.state.updateSettings({ startup:'newtab', restoreSession:false, adblock:true, httpsOnly:false, darkSites:false, keepTabs:false, theme:'dark', perfMode:'off' })`);
    await sleep(1800);
    results.performance.cleanBlank = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    await evaluate(cdp, `window.Astarix.state.navigate(${JSON.stringify(base + '/find')}, window.Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Find Test"'), 15000, 'initial navigation');
    check('renderer startup and local navigation');
    check('design tokens and visible focus states are applied', await evaluate(cdp, `
      getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().length > 0 &&
      !!getComputedStyle(document.body).fontFamily &&
      document.documentElement.style.colorScheme.length > 0
    `));
    check('browser menu uses one outline icon system without emoji', await evaluate(cdp, `
      Array.from(document.querySelectorAll('#hamburger-menu .mi-icon')).every(el =>
        el.querySelector('svg') && !/[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(el.textContent))
    `));
    check('settings controls have accessible names', await evaluate(cdp, `
      Array.from(document.querySelectorAll('#settings-panel .setting-row')).every(row => {
        const control = row.querySelector('input,select,button');
        return !control || !!control.getAttribute('aria-label');
      })
    `));
    await evaluate(cdp, `Astarix.panels.openPanel('settings'); document.querySelector('#settings-nav button[data-target="settings-advanced"]').click()`);
    check('settings section navigation works', await evaluate(cdp, `
      document.querySelector('#settings-nav button[data-target="settings-advanced"]').classList.contains('active') &&
      document.querySelector('#settings-panel .panel-body').scrollTop > 0
    `));
    await evaluate(cdp, `Astarix.panels.closePanel()`);
    for (let i = 1; i < 5; i++) {
      await evaluate(cdp, `Astarix.state.createTab()`);
      await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?clean=' + i)}, Astarix.state.store.get().activeTabId)`);
    }
    await sleep(1800);
    results.performance.cleanFiveTabs = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    for (let i = 1; i < 5; i++) await evaluate(cdp, 'Astarix.state.closeTab(Astarix.state.store.get().activeTabId)');
    await sleep(1800);
    results.performance.cleanAfterClose = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');

    const initialTabs = await evaluate(cdp, 'Astarix.state.store.get().tabs.length');
    await evaluate(cdp, 'Astarix.state.createTab()');
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'article navigation');
    const pinnedId = await evaluate(cdp, 'Astarix.state.store.get().activeTabId');
    await evaluate(cdp, `Astarix.state.setPinned(${pinnedId}, true)`);
    check('pin tab', await evaluate(cdp, `Astarix.state.store.get().tabs.find(t => t.id === ${pinnedId}).pinned`));
    await evaluate(cdp, `Astarix.state.duplicateTab(${pinnedId})`);
    check('duplicate tab', await evaluate(cdp, 'Astarix.state.store.get().tabs.length') === initialTabs + 2);
    await evaluate(cdp, `Astarix.state.closeOtherTabs(${pinnedId})`);
    check('close other tabs preserves target and pinned tabs', await evaluate(cdp, 'Astarix.state.store.get().tabs.length') === 1);
    await evaluate(cdp, `Astarix.state.closeTab(${pinnedId})`);
    await evaluate(cdp, 'Astarix.state.restoreRecentlyClosed()');
    check('restore recently closed tab', await evaluate(cdp, 'Astarix.state.store.get().tabs.length') === 1);

    const copied = await evaluate(cdp, `window.electronAPI.copyPageUrl(Astarix.state.currentTab().url)`);
    check('copy page URL uses validated main-process clipboard action', copied && copied.ok === true);
    await evaluate(cdp, `(() => { const dt=new DataTransfer(); dt.setData('text/uri-list', ${JSON.stringify(base + '/find')}); document.getElementById('content').dispatchEvent(new DragEvent('drop', {dataTransfer:dt,bubbles:true,cancelable:true})); })()`);
    await waitFor(() => guest(cdp, 'document.title === "Find Test"'), 15000, 'dropped URL navigation');
    check('valid URL drop navigates the current tab', (await evaluate(cdp, 'Astarix.state.currentTab().url')).endsWith('/find'));

    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/find')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Find Test"'), 15000, 'find page');
    await evaluate(cdp, `document.dispatchEvent(new KeyboardEvent('keydown', { key:'f', ctrlKey:true, bubbles:true }))`);
    check('Ctrl+F opens find bar', await evaluate(cdp, '!Astarix.dom.findBar.classList.contains("hidden")'));
    await evaluate(cdp, `Astarix.dom.findInput.value='Needle'; Astarix.dom.findInput.dispatchEvent(new Event('input', {bubbles:true}))`);
    await waitFor(() => evaluate(cdp, 'Astarix.dom.findCount.textContent !== "0/0"'), 10000, 'find results');
    const findCount = await evaluate(cdp, 'Astarix.dom.findCount.textContent');
    check('find-in-page reports multiple matches', /[1-3]\/3/.test(findCount));
    await evaluate(cdp, `Astarix.dom.findInput.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }))`);
    check('Escape closes find and clears highlights', await evaluate(cdp, 'Astarix.dom.findBar.classList.contains("hidden")'));

    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'tracker article');
    await waitFor(() => evaluate(cdp, 'Astarix.state.store.get().adblockStats.blocked > 0'), 10000, 'blocked tracker');
    check('ad/tracker request blocked and counted', await evaluate(cdp, 'Astarix.state.store.get().adblockStats.blocked') > 0);

    await evaluate(cdp, `window.confirm=()=>false; Astarix.state.updateSettings({httpsOnly:true})`);
    const promptCount = () => {
      try { return fs.readFileSync(path.join(outputDir, 'messagebox.log'), 'utf8').length; } catch (_) { return 0; }
    };
    const promptsBefore = promptCount();
    const httpUrl = base + '/article?https-only=1';
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(httpUrl)}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => evaluate(cdp, `Astarix.state.currentTab().url.startsWith('https://')`), 10000, 'HTTPS upgrade');
    await sleep(1200);
    const upgradedUrl = await evaluate(cdp, 'Astarix.state.currentTab().url');
    check('HTTPS-only upgrades without silent downgrade', !requests.includes('/article?https-only=1') && upgradedUrl.startsWith('https://'));
    check('failed HTTPS upgrade shows exactly one consent dialog', promptCount() - promptsBefore === 1);
    const override = await evaluate(cdp, `window.electronAPI.allowHttpOnce(${JSON.stringify(httpUrl)})`);
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(httpUrl)}, Astarix.state.store.get().activeTabId, {allowInsecure:true})`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'explicit HTTP retry');
    check('explicit HTTP override works after failed HTTPS upgrade', override && override.ok === true && requests.includes('/article?https-only=1'));
    await evaluate(cdp, `window.confirm=()=>true; Astarix.state.updateSettings({httpsOnly:false})`);

    const reader = await evaluate(cdp, 'Astarix.reader.toggle(Astarix.dom.webview, "dark")');
    check('reader mode extracts article', reader && reader.active === true);
    const readerInfo = await guest(cdp, `({text:document.querySelector('#astarix-reader-content')?.innerText||'', scripts:document.querySelectorAll('#astarix-reader-content script').length, paragraphs:document.querySelectorAll('#astarix-reader-content p').length, theme:document.querySelector('#astarix-reader-overlay')?.getAttribute('data-theme')})`);
    check('reader content is sanitized and supports dark theme', readerInfo.scripts === 0 && readerInfo.paragraphs >= 3 && readerInfo.theme === 'dark' && readerInfo.text.includes('Needle'));
    await guest(cdp, 'window.__astarixReader.exit()');
    check('reader exit preserves original page', await guest(cdp, '!document.getElementById("astarix-reader-overlay") && document.title === "Reader Test Article"'));

    await evaluate(cdp, `Astarix.state.updateSettings({theme:'light'})`);
    check('light theme applies', await evaluate(cdp, 'document.body.classList.contains("light")'));
    await evaluate(cdp, `Astarix.state.updateSettings({theme:'dark', darkSites:true})`);
    await waitFor(() => guest(cdp, 'getComputedStyle(document.documentElement).filter !== "none"'), 10000, 'dark website CSS');
    check('optional website darkening applies');
    await evaluate(cdp, `Astarix.state.updateSettings({darkSites:false})`);
    await waitFor(() => guest(cdp, 'getComputedStyle(document.documentElement).filter === "none"'), 10000, 'dark website CSS removed');

    await evaluate(cdp, `Astarix.state.addBookmark(${JSON.stringify(base + '/article')}, 'Test Bookmark')`);
    await waitFor(() => evaluate(cdp, '!Astarix.dom.bmBar.classList.contains("hidden") && Astarix.dom.bmBar.textContent.includes("Test Bookmark")'), 5000, 'bookmarks bar update');
    check('bookmarks bar updates immediately', await evaluate(cdp, '!Astarix.dom.bmBar.classList.contains("hidden") && Astarix.dom.bmBar.textContent.includes("Test Bookmark")'));
    const imported = await evaluate(cdp, 'Astarix.bookmarkIO.importFile()');
    check('bookmark import preserves folder hierarchy', imported && imported.ok && imported.added >= 1 && await evaluate(cdp, 'Astarix.state.store.get().bookmarks.some(b => b.folderPath.includes("Imported Folder"))'));
    const exported = await evaluate(cdp, 'Astarix.bookmarkIO.exportFile()');
    check('bookmark export writes Chromium HTML', exported && exported.ok && exported.count >= 2);
    const exportFile = fs.readdirSync(outputDir).filter(name => /^bookmarks-.*\.html$/.test(name)).map(name => path.join(outputDir, name)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    check('exported bookmark file contains nested folder', fs.readFileSync(exportFile, 'utf8').includes('<H3>Imported Folder</H3>'));

    await guest(cdp, `localStorage.setItem('e2e-sensitive','value')`);
    await evaluate(cdp, `document.getElementById('clear-history').checked=true; document.getElementById('clear-cache').checked=true; document.getElementById('clear-cookies').checked=true; document.getElementById('clear-local').checked=true; document.getElementById('clear-data-confirm').click()`);
    await sleep(800);
    await guest(cdp, 'location.reload()');
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'reload after storage clear');
    check('clear browsing data removes local storage', await guest(cdp, 'localStorage.getItem("e2e-sensitive") === null'));
    check('clear browsing data preserves app settings and bookmarks', await evaluate(cdp, `
      !!localStorage.getItem('astarix-settings') &&
      Astarix.state.store.get().bookmarks.some(b => b.title === 'Test Bookmark') &&
      Astarix.state.store.get().settings.theme === 'dark'
    `));

    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'bookmark star page');
    await evaluate(cdp, `Astarix.state.addBookmark(Astarix.state.currentTab().url, 'Star Test')`);
    check('bookmark star reflects current page', await evaluate(cdp, 'Astarix.dom.bookmarkBtn.classList.contains("bookmarked")'));
    await evaluate(cdp, `(() => { const orig = window.confirm; window.confirm = () => true; document.getElementById('bookmarks-clear').click(); window.confirm = orig; return true; })()`);
    check('bookmark star resyncs after clear all', await evaluate(cdp, '!Astarix.dom.bookmarkBtn.classList.contains("bookmarked")'));

    const ssClick = await evaluate(cdp, `(() => { const el = document.querySelector('[data-action="screenshot"]'); if (!el) return 'missing'; el.click(); return 'clicked'; })()`);
    let screenshot;
    try {
      await waitFor(() => fs.readdirSync(outputDir).some(name => /^screenshot-.*\.png$/.test(name)), 20000, 'screenshot save');
      screenshot = fs.readdirSync(outputDir).filter(name => /^screenshot-.*\.png$/.test(name)).map(name => path.join(outputDir, name))[0];
    } catch (err) {
      const toast = await evaluate(cdp, 'document.querySelector(".toast")?.textContent || ""').catch(e => String(e));
      const files = fs.readdirSync(outputDir);
      const wcId = await evaluate(cdp, '(() => { try { return Astarix.dom.webview.getWebContentsId(); } catch (e) { return String(e); } })()').catch(e => String(e));
      const url = await evaluate(cdp, 'Astarix.state.currentTab()?.url || ""').catch(e => String(e));
      throw new Error(err.message + ` [ssClick=${ssClick} wcId=${wcId} url=${url} toast=${JSON.stringify(toast)} files=${JSON.stringify(files)}]`);
    }
    check('page screenshot is a valid PNG', fs.statSync(screenshot).size > 1000 && fs.readFileSync(screenshot).subarray(1, 4).toString() === 'PNG');

    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/download')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => evaluate(cdp, 'Astarix.state.store.get().downloads.some(d => d.state === "completed")'), 15000, 'completed download');
    check('download completes with status', await evaluate(cdp, 'Astarix.state.store.get().downloads.some(d => d.state === "completed" && d.available)'));
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/slow')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => evaluate(cdp, 'Astarix.state.store.get().downloads.some(d => d.active && d.filename.includes("slow-download"))'), 10000, 'slow download start');
    const slowId = await evaluate(cdp, 'Astarix.state.store.get().downloads.find(d => d.active && d.filename.includes("slow-download")).id');
    await evaluate(cdp, `Astarix.state.downloadAction('pause', ${JSON.stringify(slowId)})`);
    await waitFor(() => evaluate(cdp, `Astarix.state.store.get().downloads.find(d => d.id === ${JSON.stringify(slowId)})?.paused`), 10000, 'download pause');
    check('download pause works', true);
    await evaluate(cdp, `Astarix.state.downloadAction('resume', ${JSON.stringify(slowId)})`);
    await waitFor(() => evaluate(cdp, `Astarix.state.store.get().downloads.find(d => d.id === ${JSON.stringify(slowId)})?.paused === false`), 10000, 'download resume');
    check('download resume works', true);
    await evaluate(cdp, `Astarix.state.downloadAction('cancel', ${JSON.stringify(slowId)})`);
    await waitFor(() => evaluate(cdp, `Astarix.state.store.get().downloads.find(d => d.id === ${JSON.stringify(slowId)})?.state === 'cancelled'`), 10000, 'download cancel');
    check('download cancel works', true);

    const translation = await evaluate(cdp, `Astarix.translation.translate('https://example.com/article', Astarix.state.store.get().settings)`);
    check('translation provider abstraction returns disclosed URL', !!translation.url && /translate\.google\.com/.test(translation.url) && !!translation.disclosure);
    const invalidRelease = await evaluate(cdp, `Astarix.electronAPI ? window.electronAPI.openRelease('https://evil.example/') : Promise.resolve({ok:false})`);
    check('release IPC rejects non-official URLs', invalidRelease && invalidRelease.ok === false);
    let update;
    try { update = await evaluate(cdp, 'window.electronAPI.checkUpdate()'); } catch (err) { update = { error: err.message }; }
    if (update && update.error) results.warnings.push('Live update check unavailable: ' + update.error);
    else check('official GitHub update endpoint responds', !!update.tag);

    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/test.pdf')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => evaluate(cdp, `(Astarix.state.currentTab()?.url||'').endsWith('/test.pdf')`), 10000, 'PDF navigation');
    await sleep(1500);
    check('Chromium opens a two-page PDF over HTTP', await guest(cdp, 'location.pathname.endsWith("/test.pdf") || document.querySelector("embed") !== null'));
    results.warnings.push('PDF multi-page controls are rendered by Chromium internals; automated DOM assertions cannot inspect its shadow UI.');
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?after-pdf=1')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 20000, 'navigation away from PDF');

    await evaluate(cdp, `Astarix.state.updateSettings({keepTabs:false})`);
    for (let i = 0; i < 5; i++) {
      await evaluate(cdp, `Astarix.state.createTab()`);
      await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?tab=' + i)}, Astarix.state.store.get().activeTabId)`);
    }
    await sleep(1200);
    const defaultLoad = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    await sleep(4000);
    const defaultIdle = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    results.performance.default = { fiveTabsLoad: defaultLoad, fiveTabsIdle: defaultIdle };
    check('default mode keeps five tabs without a live pool', await evaluate(cdp, 'Astarix.state.store.get().tabs.length >= 5 && (!Astarix.tabpool || Astarix.tabpool.count() === 0)'));
    for (let i = 5; i < 10; i++) {
      await evaluate(cdp, `Astarix.state.createTab()`);
      await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?tab=' + i)}, Astarix.state.store.get().activeTabId)`);
    }
    await sleep(1500);
    results.performance.default.tenTabs = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    for (let i = 0; i < 5; i++) await evaluate(cdp, 'Astarix.state.closeTab(Astarix.state.store.get().activeTabId)');
    await sleep(2500);
    results.performance.default.afterRepeatedClose = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    check('memory remains bounded after repeated tab close', results.performance.default.afterRepeatedClose.memoryMB <= results.performance.default.tenTabs.memoryMB * 1.1 && results.performance.default.afterRepeatedClose.processes <= results.performance.default.fiveTabsIdle.processes + 1);

    await evaluate(cdp, `Astarix.state.updateSettings({keepTabs:true, keepAliveCap:2})`);
    await evaluate(cdp, 'Astarix.state.createTab()');
    check('new tab in keep-alive mode clears the previous active webview', await evaluate(cdp, 'Astarix.activeWebview === null && Astarix.dom.ntp.classList.contains("active")'));
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?pool=newtab')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'new pooled tab navigation');
    const pooledNavState = await evaluate(cdp, `(() => {
      const active = Astarix.activeWebview;
      let activeUrl = '';
      let baseUrl = '';
      try { activeUrl = active && active.getURL ? String(active.getURL() || '') : ''; } catch (_) {}
      try { baseUrl = Astarix.dom.baseWebview && Astarix.dom.baseWebview.getURL ? String(Astarix.dom.baseWebview.getURL() || '') : ''; } catch (_) {}
      return {
        currentUrl: String((Astarix.state.currentTab() && Astarix.state.currentTab().url) || ''),
        hasActive: !!active,
        activeUrl,
        baseUrl,
      };
    })()`);
    check('new tab navigation updates current tab URL to pooled target', pooledNavState.currentUrl.includes('pool=newtab'));
    check('new tab navigation selects a pooled active webview', pooledNavState.hasActive === true);
    check('new tab navigation loads the pooled target in the active webview', pooledNavState.activeUrl.includes('pool=newtab'));
    check('new tab navigation parks the base webview on about:blank', pooledNavState.baseUrl === 'about:blank');
    for (let i = 0; i < 5; i++) {
      await evaluate(cdp, 'Astarix.state.createTab()');
      await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?pool=' + i)}, Astarix.state.store.get().activeTabId)`);
    }
    check('keep-alive pool respects configured cap', await evaluate(cdp, 'Astarix.tabpool.count() <= 2'));
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'pooled article');
    await guest(cdp, 'window.__keepAliveMarker = "preserved"');
    const activeId = await evaluate(cdp, 'Astarix.state.store.get().activeTabId');
    // With a hard cap, only a tab that is still in the live pool can keep its
    // document state. Pick another live tab, not an evicted one.
    const otherId = await evaluate(cdp, `Astarix.state.store.get().tabs.find(t => t.id !== ${activeId} && Astarix.tabpool.element(t.id)).id`);
    await evaluate(cdp, `Astarix.state.activateTab(${otherId})`);
    await evaluate(cdp, `Astarix.state.activateTab(${activeId})`);
    check('live tab preserves document state across switching', await guest(cdp, 'window.__keepAliveMarker === "preserved"'));
    await sleep(1200);
    results.performance.keepAlive = await evaluate(cdp, 'window.electronAPI.performanceMetrics()');
    await evaluate(cdp, `Astarix.state.updateSettings({keepTabs:false})`);
    check('disabling keep-alive releases every pooled guest', await evaluate(cdp, 'Astarix.tabpool.count() === 0'));

    const beforeCycle = await evaluate(cdp, 'Astarix.state.store.get().engine');
    await evaluate(cdp, 'Astarix.state.cycleEngine()');
    const afterCycle = await evaluate(cdp, 'Astarix.state.store.get().engine');
    await evaluate(cdp, `Astarix.state.updateSettings({theme:'dark'})`);
    check('engine cycling persists through later settings updates', beforeCycle !== afterCycle && await evaluate(cdp, 'Astarix.state.store.get().engine') === afterCycle);

    await evaluate(cdp, `(() => { while (Astarix.state.store.get().tabs.length < 30) Astarix.state.createTab(); return true; })()`);
    const beforeCap = await evaluate(cdp, `({id:Astarix.state.store.get().activeTabId, url:Astarix.state.currentTab().url})`);
    const atCap = await evaluate(cdp, 'Astarix.state.createTab()');
    const afterCap = await evaluate(cdp, `({id:Astarix.state.store.get().activeTabId, url:Astarix.state.currentTab().url})`);
    check('createTab returns null at MAX_TABS without reusing the active tab', atCap === null && afterCap.id === beforeCap.id && afterCap.url === beforeCap.url);
    await evaluate(cdp, `Astarix.state.closeOtherTabs(Astarix.state.store.get().tabs[0].id)`);

    await evaluate(cdp, `Astarix.state.updateSettings({suggestions:true})`);
    await evaluate(cdp, `(() => {
      window.__origFetch = window.fetch;
      window.fetch = async (u) => {
        const stale = String(u).includes('aaa');
        await new Promise(resolve => setTimeout(resolve, stale ? 700 : 60));
        return { ok: true, json: async () => ['', [stale ? 'stale-result' : 'fresh-result']] };
      };
      Astarix.state.scheduleSuggestions('aaaaa', () => Astarix.state.showSuggestions('stale', ['stale-result']));
      Astarix.state.scheduleSuggestions('bb', list => Astarix.state.showSuggestions('bb', list));
      return true;
    })()`);
    await sleep(2500);
    check('stale suggestion responses cannot replace the current results', await evaluate(cdp, `
      document.getElementById('omnibox-suggestions').textContent.includes('fresh-result') &&
      !document.getElementById('omnibox-suggestions').textContent.includes('stale-result')
    `));
    await evaluate(cdp, `(() => { window.fetch = window.__origFetch; Astarix.state.hideSuggestions(); return true; })()`);

    await evaluate(cdp, `(() => {
      const el = Astarix.dom.webview;
      el.isLoadingMainFrame = () => true;
      el.stop = () => { window.__stopCalled = true; };
      document.getElementById('reload-btn').click();
      return true;
    })()`);
    check('Stop button stops a loading page instead of reloading it', await evaluate(cdp, 'window.__stopCalled === true'));
    await evaluate(cdp, `(() => { const el = Astarix.dom.webview; delete el.isLoadingMainFrame; delete el.stop; return true; })()`);
    await evaluate(cdp, 'Astarix.state.createTab(); Astarix.state.createTab()');
    const rightTarget = await evaluate(cdp, 'Astarix.state.store.get().tabs[1].id');
    await evaluate(cdp, `Astarix.state.closeTabsToTheRight(${rightTarget})`);
    check('close tabs to the right preserves the target and active tab', await evaluate(cdp, 'Astarix.state.store.get().tabs.length') === 2);

    await evaluate(cdp, `Astarix.state.updateSettings({startup:'session', restoreSession:true, keepTabs:false})`);
    await evaluate(cdp, `Astarix.state.closeOtherTabs(Astarix.state.store.get().tabs[0].id)`);
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/find')}, Astarix.state.store.get().activeTabId)`);
    await evaluate(cdp, 'Astarix.state.createTab()');
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?restore=1')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Reader Test Article"'), 15000, 'session article');
    const expectedSessionTabs = await evaluate(cdp, 'Astarix.state.store.get().tabs.length');
    await evaluate(cdp, 'Astarix.app.prepareClose()');
    const savedSession = JSON.parse(fs.readFileSync(path.join(userData, 'session.json'), 'utf8'));
    check('normal close persists validated session', savedSession.tabs.length === expectedSessionTabs && savedSession.tabs.every(tab => /^https?:/.test(tab.url) || tab.url === ''));
    await evaluate(cdp, 'window.electronAPI.close()');
    await session.exited;
    session.cdp.close();

    session = await launch('session restore launch');
    cdp = session.cdp;
    await waitFor(() => evaluate(cdp, 'Astarix.state.store.get().tabs.length >= 2'), 15000, 'restored session tabs');
    check('normal restart restores open tabs and active tab', await evaluate(cdp, 'Astarix.state.store.get().tabs.length') === expectedSessionTabs && await evaluate(cdp, 'Astarix.state.store.get().activeTabId != null'));

    await evaluate(cdp, 'Astarix.app.prepareClose()');
    session.child.kill();
    await session.exited;
    session.cdp.close();
    check('unexpected shutdown leaves last atomic session intact', JSON.parse(fs.readFileSync(path.join(userData, 'session.json'), 'utf8')).tabs.length === expectedSessionTabs);

    session = await launch('unexpected shutdown restore launch');
    cdp = session.cdp;
    await waitFor(() => evaluate(cdp, 'Astarix.state.store.get().tabs.length >= 2'), 15000, 'restored after unexpected shutdown');
    check('restart after unexpected shutdown restores session', await evaluate(cdp, 'Astarix.state.store.get().tabs.length') === expectedSessionTabs);
    await evaluate(cdp, 'window.electronAPI.close()');
    await session.exited;
    session.cdp.close();

    fs.writeFileSync(path.join(userData, 'session.json'), '{corrupted');
    session = await launch('corrupt session launch');
    cdp = session.cdp;
    check('corrupted session falls back to one safe new tab', await evaluate(cdp, 'Astarix.state.store.get().tabs.length === 1 && Astarix.state.currentTab().url === ""'));
    await evaluate(cdp, 'window.electronAPI.close()');
    await session.exited;
    session.cdp.close();
    session = null;

    // ── AI assistant through a mocked local provider ──────────
    session = await launch('AI launch');
    cdp = session.cdp;
    const aiState = await evaluate(cdp, 'window.electronAPI.aiState()');
    const aiCatalog = await evaluate(cdp, 'window.electronAPI.aiProviders()');
    check('AI state is public and never contains a key', aiState && aiState.hasKey === false && !Object.prototype.hasOwnProperty.call(aiState, 'key') && aiCatalog && Array.isArray(aiCatalog.providers) && aiCatalog.providers.length > 0);

    const badEndpoint = await evaluate(cdp, `window.electronAPI.aiConfigure({enabled:true,endpoint:'file:///etc/passwd',model:'x'})`);
    check('AI rejects unsafe provider endpoints', badEndpoint && badEndpoint.ok === false);

    const configured = await evaluate(cdp, `window.electronAPI.aiConfigure({enabled:true,providerId:'openai-compatible',displayName:'Mock Provider',endpoint:${JSON.stringify(base + '/ai')},model:'mock-model',temperature:0.2,maxTokens:256,timeoutMs:10000,allowLocal:true})`);
    check('AI provider is configurable through validated IPC', configured && configured.ok === true);

    const noConsent = await evaluate(cdp, `window.electronAPI.aiChat({requestId:'req-e2e-deny',mode:'ask',messages:[{role:'user',content:'hi'}],pageContext:{consent:false,text:'secret'}})`);
    check('AI rejects page context without explicit consent', noConsent && noConsent.ok === false);

    const keyResult = await evaluate(cdp, `window.electronAPI.aiSetKey('sk-e2e-fake-value-12345','session')`);
    const keyState = await evaluate(cdp, 'window.electronAPI.aiState()');
    check('API key is masked and never returned to the renderer', keyResult && keyResult.ok === true && keyState.hasKey === true && !JSON.stringify(keyState).includes('sk-e2e-fake'));

    await evaluate(cdp, `(async()=>{if(!window.Astarix.aiPanel){await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='core/ai-panel.js';s.onload=resolve;s.onerror=reject;document.head.appendChild(s);});}window.Astarix.aiPanel.open('ask');return true;})()`);
    check('AI panel opens as a docked column beside the page', await evaluate(cdp, `!document.getElementById('ai-panel').classList.contains('hidden') && document.getElementById('content').getBoundingClientRect().width < window.innerWidth - 200`));

    await evaluate(cdp, `document.getElementById('ai-input').value='Hello mock';window.Astarix.aiPanel.send()`);
    await waitFor(() => evaluate(cdp, `document.getElementById('ai-transcript').textContent.includes('Mock assistant reply')`), 15000, 'streamed AI reply');
    check('streamed AI response is rendered as plain text', await evaluate(cdp, `document.querySelectorAll('#ai-transcript .msg.assistant .msg-body').length >= 1 && !document.querySelector('#ai-transcript').innerHTML.includes('<img')`));

    check('the renderer-owned consent API is removed', await evaluate(cdp, `typeof window.electronAPI.aiConsent === 'undefined' && typeof window.electronAPI.aiConsentRequest === 'function'`));

    const consentLog = () => { try { return fs.readFileSync(path.join(outputDir, 'consent-dialogs.log'), 'utf8'); } catch (_) { return ''; } };
    const setConsent = decision => fs.writeFileSync(path.join(outputDir, 'consent-decision.json'), JSON.stringify(decision));

    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/article?ai=1')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.body && document.body.innerText.length > 20'), 15000, 'AI page context fixture');
    setConsent('cancel');
    await evaluate(cdp, `document.getElementById('ai-context-toggle').checked=true;document.getElementById('ai-input').value='Summarize this page';void window.Astarix.aiPanel.send();true`);
    await waitFor(() => consentLog().length > 0, 10000, 'main-process consent dialog');
    check('AI page sharing requires a main-process disclosure dialog', consentLog().includes('Mock Provider') && consentLog().includes('A Genuine Test Article'));
    await waitFor(() => evaluate(cdp, `document.getElementById('ai-transcript').textContent.includes('Page sharing was cancelled')`), 10000, 'AI consent cancellation');
    check('AI page sharing can be cancelled before any request', true);

    const forged = await evaluate(cdp, `window.electronAPI.aiConsentRequest({requestId:'req-e2e-forged',mode:'ask',messages:[{role:'user',content:'hi'}]})`);
    check('a renderer cannot forge consent without dialog approval', forged && forged.ok === false && !forged.token);

    setConsent('approve');
    const dialogsBefore = consentLog().length;
    await evaluate(cdp, `document.getElementById('ai-input').value='Summarize this page';void window.Astarix.aiPanel.send();true`);
    await waitFor(() => evaluate(cdp, `document.getElementById('ai-transcript').textContent.split('Mock assistant reply').length >= 3`), 15000, 'consented AI reply');
    check('AI request with explicit consent returns a mock response', consentLog().length > dialogsBefore);

    const grant = await evaluate(cdp, `(async()=>{const r=await window.electronAPI.aiConsentRequest({requestId:'req-e2e-replay',mode:'ask',messages:[{role:'user',content:'replay check'}]});return r;})()`);
    check('an approved dialog returns a single-use token', grant && grant.ok === true && typeof grant.token === 'string' && grant.token.length === 48);
    const replayPayload = { requestId: 'req-e2e-replay', mode: 'ask', messages: [{ role: 'user', content: 'replay check' }], consentToken: grant.token };
    const firstUse = await evaluate(cdp, `window.electronAPI.aiChat(${JSON.stringify(replayPayload)})`);
    const secondUse = await evaluate(cdp, `window.electronAPI.aiChat(${JSON.stringify(replayPayload)})`);
    check('a consent token cannot be replayed', firstUse && firstUse.ok === true && secondUse && secondUse.ok === false);

    const changedGrant = await evaluate(cdp, `(async()=>{const r=await window.electronAPI.aiConsentRequest({requestId:'req-e2e-change',mode:'ask',messages:[{role:'user',content:'change check'}]});return r;})()`);
    await evaluate(cdp, `Astarix.state.navigate(${JSON.stringify(base + '/find')}, Astarix.state.store.get().activeTabId)`);
    await waitFor(() => guest(cdp, 'document.title === "Find Test"'), 15000, 'changed page fixture');
    const changed = await evaluate(cdp, `window.electronAPI.aiChat(${JSON.stringify({ requestId: 'req-e2e-change', mode: 'ask', messages: [{ role: 'user', content: 'change check' }], consentToken: changedGrant.token })})`);
    check('changing the page after approval invalidates consent', changed && changed.ok === false);

    await evaluate(cdp, `window.Astarix.aiPanel.close();window.electronAPI.aiClearKey();window.electronAPI.aiConfigure({enabled:false,providerId:'openai-compatible',displayName:'OpenAI-compatible',endpoint:'https://api.openai.com/v1',model:'gpt-4o-mini',temperature:0.3,maxTokens:1200,timeoutMs:30000,allowLocal:false})`);
    check('AI panel closes and persists its state', await evaluate(cdp, `document.getElementById('ai-panel').classList.contains('hidden') && window.Astarix.state.store.get().settings.aiPanelOpen === false`));

    // ── Advanced custom providers through real IPC ────────────
    const providerCatalog = await evaluate(cdp, 'window.electronAPI.aiProviderList()');
    check('AI catalog exposes protocols, presets and key-free definitions',
      providerCatalog && providerCatalog.protocols.length === 2 && providerCatalog.presets.length >= 2
      && Array.isArray(providerCatalog.definitions) && providerCatalog.definitions.length >= 1
      && providerCatalog.definitions.every(item => !Object.prototype.hasOwnProperty.call(item, 'key')
        && !Object.prototype.hasOwnProperty.call(item, 'apiKey'))
      && !JSON.stringify(providerCatalog).includes('sk-e2e-fake'));

    const addedProvider = await evaluate(cdp, `window.electronAPI.aiProviderAdd({name:'Mock Second',description:'E2E provider',protocol:'openai-compatible',adapterId:'openai-compatible',endpoint:${JSON.stringify(base + '/ai')},model:'mock-model',modelName:'Mock Model',models:[{id:'mock-model',name:'Mock Model'}],allowLocal:true,customHeaders:[{name:'X-Test',value:'e2e'}],capabilities:{streaming:true,temperature:true,maxTokens:true,translation:true,models:true},enabled:true})`);
    check('AI custom provider is added with a safe custom header',
      addedProvider && addedProvider.ok === true && addedProvider.value.customHeaders[0].name === 'X-Test');

    const forbidden = await evaluate(cdp, `window.electronAPI.aiProviderAdd({name:'Bad headers',protocol:'openai-compatible',adapterId:'openai-compatible',endpoint:'https://safe.example.test/v1',model:'m',customHeaders:[{name:'Authorization',value:'Bearer leaked'}]})`);
    check('AI rejects forbidden custom headers through IPC', forbidden && forbidden.ok === false);

    const unsupported = await evaluate(cdp, `window.electronAPI.aiProviderAdd({name:'Unsupported',protocol:'custom-adapter',adapterId:'not-registered',endpoint:'https://safe.example.test/v1',model:'m'})`);
    check('AI unsupported protocol is reported transparently', unsupported && unsupported.ok === false && /Unsupported protocol/.test(unsupported.error));

    const secondId = addedProvider.value.id;
    const originalDefinition = JSON.stringify(providerCatalog.definitions.find(item => item.id === 'primary'));
    const activated = await evaluate(cdp, `window.electronAPI.aiProviderActivate(${JSON.stringify(secondId)})`);
    const afterCatalog = await evaluate(cdp, 'window.electronAPI.aiProviderList()');
    check('AI provider activation preserves other provider settings', activated && activated.ok === true
      && JSON.stringify(afterCatalog.definitions.find(item => item.id === 'primary')) === originalDefinition);

    const refreshed = await evaluate(cdp, `window.electronAPI.aiModelsRefresh(${JSON.stringify(secondId)})`);
    check('AI model list is fetched from a mocked API', refreshed && refreshed.ok === true
      && refreshed.models.some(item => item.id === 'mock-model'));

    const manual = await evaluate(cdp, `window.electronAPI.aiModelAdd(${JSON.stringify(secondId)},{id:'manual-model',name:'Manual Model'})`);
    const selected = await evaluate(cdp, `window.electronAPI.aiModelSelect(${JSON.stringify(secondId)},'manual-model')`);
    check('AI model can be added by hand and selected', manual && manual.ok === true
      && selected && selected.ok === true && selected.state.model === 'manual-model');

    const testOk = await evaluate(cdp, `window.electronAPI.aiProviderTest(${JSON.stringify(secondId)})`);
    check('AI connection test reports a successful result code', testOk && testOk.ok === true
      && testOk.code === 'success' && typeof testOk.latencyMs === 'number');

    const authProvider = await evaluate(cdp, `window.electronAPI.aiProviderAdd({name:'Auth failure',protocol:'openai-compatible',adapterId:'openai-compatible',endpoint:${JSON.stringify(base + '/fail-auth')},model:'m',allowLocal:true,enabled:true})`);
    const authTest = await evaluate(cdp, `window.electronAPI.aiProviderTest(${JSON.stringify(authProvider.value.id)})`);
    check('AI connection test reports authentication failure without leaking secrets', authTest && authTest.code === 'auth-failed'
      && !JSON.stringify(authTest).includes('sk-should-never-leak'));

    const rateProvider = await evaluate(cdp, `window.electronAPI.aiProviderAdd({name:'Rate limit',protocol:'openai-compatible',adapterId:'openai-compatible',endpoint:${JSON.stringify(base + '/fail-rate')},model:'m',allowLocal:true,enabled:true})`);
    const rateTest = await evaluate(cdp, `window.electronAPI.aiProviderTest(${JSON.stringify(rateProvider.value.id)})`);
    check('AI connection test reports rate limiting', rateTest && rateTest.code === 'rate-limited');

    const subsectionCount = await evaluate(cdp, `(async()=>{window.Astarix.panels.openPanel('settings');document.querySelector('#settings-nav button[data-target="settings-ai"]').click();await new Promise(r=>setTimeout(r,300));return document.querySelectorAll('#settings-ai .ai-subnav button').length})()`);
    check('AI settings expose five subsections', subsectionCount === 5);

    const formOpens = await evaluate(cdp, `(async()=>{document.getElementById('ai-add-provider').click();await new Promise(r=>setTimeout(r,100));return !document.getElementById('ai-provider-form').classList.contains('hidden') && !!document.getElementById('ai-pd-protocol')})()`);
    check('AI custom provider form opens in settings', formOpens === true);

    const disabledAction = await evaluate(cdp, `(async()=>{const id=${JSON.stringify(secondId)};await window.electronAPI.aiProviderUpdate(id,{capabilities:{streaming:true,temperature:true,maxTokens:true,translation:false,models:true}});window.Astarix.aiPanel.open('ask');await new Promise(r=>setTimeout(r,200));const result=document.querySelector('#ai-panel .ai-actions button[data-ai-action="translate"]').disabled;window.Astarix.aiPanel.close();await window.electronAPI.aiProviderUpdate(id,{capabilities:{streaming:true,temperature:true,maxTokens:true,translation:true,models:true}});return result})()`);
    check('AI disables an action the selected provider cannot perform', disabledAction === true);

    await evaluate(cdp, `(async()=>{await window.electronAPI.aiProviderRemove(${JSON.stringify(authProvider.value.id)});await window.electronAPI.aiProviderRemove(${JSON.stringify(rateProvider.value.id)});await window.electronAPI.aiProviderRemove(${JSON.stringify(secondId)});await window.electronAPI.aiProviderActivate('primary');await window.electronAPI.aiConfigure({enabled:false,providerId:'openai-compatible',displayName:'OpenAI-compatible',endpoint:'https://api.openai.com/v1',model:'gpt-4o-mini',temperature:0.3,maxTokens:1200,timeoutMs:30000,allowLocal:false});window.Astarix.aiPanel.close();window.Astarix.panels.closePanel();return true})()`);
    check('AI provider cleanup restores the original configuration', await evaluate(cdp, `window.electronAPI.aiProviderList().then(c=>c.definitions.length===1 && c.activeId==='primary')`));

    await evaluate(cdp, 'window.electronAPI.close()');
    await session.exited;
    session.cdp.close();
    session = null;

    // Electron 43 emits a sandbox teardown error when a guest webview is
    // removed (keep-alive eviction / tab close). Filter only those exact
    // framework messages; every application exception still fails the run.
    const frameworkTeardown = msg =>
      /sandboxed_renderer\.bundle\.js script failed to run/.test(msg) ||
      /Cannot destructure property 'preloadScripts' of 'binding\.startupData'/.test(msg);
    const teardownErrors = rendererErrors.filter(frameworkTeardown);
    const appErrors = rendererErrors.filter(msg => !frameworkTeardown(msg));
    if (teardownErrors.length) results.warnings.push(`Electron sandbox teardown messages (${teardownErrors.length}), unrelated to app code`);
    if (appErrors.length) console.log('APPLICATION RENDERER ERRORS:', JSON.stringify(appErrors.slice(0, 10)));
    check('no uncaught application renderer exceptions during integration run', appErrors.length === 0);
    if (appErrors.length) results.warnings.push(...appErrors);
    console.log('E2E CHECKS:', results.checks.length);
    console.log('PERFORMANCE:', JSON.stringify(results.performance, null, 2));
    if (results.warnings.length) console.log('WARNINGS:\n- ' + results.warnings.join('\n- '));
    console.log('E2E OUTPUT:', work);
  } finally {
    if (session && session.child.exitCode === null) {
      try { await evaluate(session.cdp, 'window.electronAPI.close()'); } catch (_) {}
      await Promise.race([session.exited, sleep(3000)]);
      if (session.child.exitCode === null) session.child.kill();
    }
    server.close();
  }
}

main().catch(err => {
  console.error('E2E FAILED:', err && err.stack ? err.stack : String(err));
  server.close();
  process.exitCode = 1;
});
