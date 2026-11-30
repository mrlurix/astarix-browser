const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('hamburger menu hides visible scrollbar while keeping scroll access', () => {
  const css = read('renderer/styles.css');
  const menuBlock = css.match(/#hamburger-menu\s*\{[^}]+\}/);
  assert.ok(menuBlock, 'menu CSS block exists');
  const block = menuBlock[0];
  assert.match(block, /overflow(?:-y)?\s*:\s*auto/);
  assert.match(block, /scrollbar-width\s*:\s*none/);
  assert.match(css, /#hamburger-menu::-webkit-scrollbar\s*\{\s*display\s*:\s*none/);
});

test('hamburger menu exposes accessibility state and keyboard close support', () => {
  const html = read('renderer/index.html');
  const panels = read('renderer/core/panels.js');
  const app = read('renderer/app.js');
  assert.match(html, /id="menu-btn"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"|id="menu-btn"[^>]*aria-expanded="false"[^>]*aria-haspopup="menu"/);
  assert.match(panels, /setAttribute\('aria-expanded'/);
  assert.match(app, /Escape/);
  assert.match(app, /closeMenu\(\)/);
});

test('hamburger menu keeps all 25 actions', () => {
  const html = read('renderer/index.html');
  const menu = html.match(/<div id="hamburger-menu[\s\S]*?<\/div>\s*<!-- Layered architecture|<div id="hamburger-menu[\s\S]*?<\/div>\s*<script/);
  const block = menu ? menu[0] : html;
  const actions = [...block.matchAll(/data-action="([^"]+)"/g)].map(m => m[1]);
  assert.equal(actions.length, 25);
  const required = ['newtab','reopen','ai-chat','ai-summarize','ai-explain','bookmarks','history','downloads','extensions','privacy','copyurl','screenshot','reader','translate','import-bm','export-bm','zoom-in','zoom-out','zoom-reset','fullscreen','devtools','settings','update','about','exit'];
  required.forEach(a => assert.ok(actions.includes(a), a));
});

test('tab close button uses SVG icon with accessible name and >=24px hitbox', () => {
  const ui = read('renderer/core/ui.js');
  const css = read('renderer/styles.css');
  assert.match(ui, /className\s*=\s*'tab-close'/);
  assert.match(ui, /aria-label|ariaLabel/);
  assert.match(ui, /svg|createElementNS/);
  const closeBlock = css.match(/\.tab-close\s*\{[^}]+\}/);
  assert.ok(closeBlock, 'tab-close CSS block exists');
  const width = closeBlock[0].match(/width\s*:\s*(\d+)px/);
  const height = closeBlock[0].match(/height\s*:\s*(\d+)px/);
  assert.ok(width && Number(width[1]) >= 24, 'width >= 24');
  assert.ok(height && Number(height[1]) >= 24, 'height >= 24');
});