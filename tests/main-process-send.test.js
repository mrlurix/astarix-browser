const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createRendererSender } = require('../lib/renderer-bridge');

test('sendToRenderer sends to valid main window webContents', () => {
  const sends = [];
  const mainWindow = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (ch, payload) => sends.push({ ch, payload }) } };
  const send = createRendererSender(() => mainWindow);
  send('tab-favicon-updated', { webContentsId: 7, favicon: 'https://x.test/f.png' });
  assert.deepEqual(sends, [{ ch: 'tab-favicon-updated', payload: { webContentsId: 7, favicon: 'https://x.test/f.png' } }]);
});

test('sendToRenderer does nothing when mainWindow is missing', () => {
  const send = createRendererSender(() => null);
  assert.doesNotThrow(() => send('tab-favicon-updated', {}));
});

test('sendToRenderer does nothing when mainWindow is destroyed', () => {
  const sends = [];
  const mainWindow = { isDestroyed: () => true, webContents: { isDestroyed: () => false, send: (...args) => sends.push(args) } };
  const send = createRendererSender(() => mainWindow);
  send('tab-favicon-updated', {});
  assert.equal(sends.length, 0);
});

test('sendToRenderer does nothing when webContents is destroyed', () => {
  const sends = [];
  const mainWindow = { isDestroyed: () => false, webContents: { isDestroyed: () => true, send: (...args) => sends.push(args) } };
  const send = createRendererSender(() => mainWindow);
  send('tab-favicon-updated', {});
  assert.equal(sends.length, 0);
});

test('sendToRenderer does nothing when webContents missing', () => {
  const mainWindow = { isDestroyed: () => false, webContents: null };
  const send = createRendererSender(() => mainWindow);
  assert.doesNotThrow(() => send('tab-favicon-updated', {}));
});

test('main.js defines sendToRenderer before use (regression for 1.5.0 crash)', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /createRendererSender\(\(\) => mainWindow\)/);
  assert.match(main, /sendToRenderer\('tab-favicon-updated'/);
  const defIdx = main.indexOf('const sendToRenderer = createRendererSender');
  const useIdx = main.indexOf("sendToRenderer('tab-favicon-updated'");
  assert.ok(defIdx >= 0 && useIdx > defIdx, 'sendToRenderer must be defined before favicon handler use');
});

test('favicon guest handler cleans up on destroyed', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /guest\.once\('destroyed'/);
  assert.match(main, /removeListener\('page-favicon-updated', onFavicon\)/);
});
