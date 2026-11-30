function createRendererSender(getWindow) {
  return function sendToRenderer(channel, payload) {
    const win = typeof getWindow === 'function' ? getWindow() : getWindow;
    if (!win || typeof win.isDestroyed !== 'function' || win.isDestroyed()) return false;
    const wc = win.webContents;
    if (!wc || typeof wc.isDestroyed !== 'function' || wc.isDestroyed()) return false;
    if (typeof wc.send !== 'function') return false;
    wc.send(channel, payload);
    return true;
  };
}

module.exports = { createRendererSender };
