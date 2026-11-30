const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function loadConfig() {
  const localStorage = (() => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: (k) => m.delete(k),
      clear: () => m.clear(),
    };
  })();
  const window = { Astarix: {}, localStorage, matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const document = { createElement: () => ({ textContent: '', innerHTML: '' }) };
  const context = vm.createContext({ window, document, localStorage, URL, console, setTimeout, clearTimeout });
  vm.runInContext(read('renderer/core/config.js'), context, { filename: 'config.js' });
  return { window, localStorage };
}

test('favicon validation accepts safe http/https/data image URLs and rejects unsafe values', () => {
  const validation = require('../lib/validation');
  assert.equal(typeof validation.isSafeFavicon, 'function');
  assert.equal(validation.isSafeFavicon('https://example.com/favicon.ico'), true);
  assert.equal(validation.isSafeFavicon('http://example.com/icon.png'), true);
  assert.equal(validation.isSafeFavicon('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(validation.isSafeFavicon('data:image/x-icon;base64,AA=='), true);
  assert.equal(validation.isSafeFavicon('javascript:alert(1)'), false);
  assert.equal(validation.isSafeFavicon('file:///C:/secret.ico'), false);
  assert.equal(validation.isSafeFavicon('data:text/html;base64,PGgxPjwvaDE+'), false);
  assert.equal(validation.isSafeFavicon('https://example.com/' + 'a'.repeat(3000)), false);
  assert.equal(validation.isSafeFavicon('data:image/png;base64,' + 'A'.repeat(50000)), false);
});

test('renderer config exposes favicon sanitizer consistent with main validation', () => {
  const { window } = loadConfig();
  const C = window.Astarix.config;
  assert.equal(typeof C.isSafeFavicon, 'function');
  assert.equal(C.sanitizeFavicon('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(C.sanitizeFavicon('javascript:alert(1)'), '');
});

test('tab and recent pages render favicon with safe fallback', () => {
  const ui = read('renderer/core/ui.js');
  const css = read('renderer/styles.css');
  assert.match(ui, /tab-favicon|favicon/);
  assert.match(ui, /referrerPolicy|no-referrer/);
  assert.match(ui, /addEventListener\('error'|onerror/);
  assert.match(ui, /recent-favicon|renderRecent/);
  assert.match(css, /\.tab-icon img|\.tab-favicon/);
  assert.match(css, /\.recent-favicon|\.recent-icon/);
});

test('history persistence and clear behavior are wired', () => {
  const state = read('renderer/core/state.js');
  assert.match(state, /astarix-history/);
  assert.match(state, /persistHistory|writeStored\('astarix-history/);
  assert.match(state, /favicon/);
  assert.match(state, /clearHistory/);
  assert.match(state, /removeItem\(HISTORY_KEY\)|removeItem\('astarix-history/);
});

test('main process forwards validated page favicons to renderer', () => {
  const main = read('main.js');
  const preload = read('preload.js');
  assert.match(main, /page-favicon-updated/);
  assert.match(main, /tab-favicon-updated|sendToRenderer\('tab-favicon-updated/);
  assert.match(preload, /onTabFaviconUpdated|tab-favicon-updated/);
});