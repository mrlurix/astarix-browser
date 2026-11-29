'use strict';

// A fetch-compatible function that pins the TCP connection to an address that
// was validated immediately before the request. Node's global fetch resolves
// DNS again inside undici, which leaves a rebinding window. This helper does
// the resolution and the connection in one step with a fixed lookup callback.
const http = require('http');
const https = require('https');

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_JSON_CHARS = 256 * 1024;

function createPinnedFetch(options) {
  const { host, dns, validation, allowLocal } = options;
  if (!host || !dns || !validation) throw new Error('Pinned fetch needs a host, resolver and validator');

  return async function pinnedFetch(url, init = {}) {
    const target = new URL(String(url));
    if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error('Unsupported protocol');
    const addresses = await dns.lookup(host, { all: true });
    const checked = validation.assertResolvedAddress(addresses, allowLocal === true);
    if (!checked.ok) throw new Error(checked.error);
    const chosen = addresses.find(entry => validation.isLoopbackIp(entry.address) === (allowLocal === true)) || addresses[0];
    const address = typeof chosen === 'string' ? chosen : chosen.address;
    const family = typeof chosen === 'string' ? (address.includes(':') ? 6 : 4) : chosen.family;
    if (!validation.assertResolvedAddress([{ address }], allowLocal === true).ok) throw new Error('Resolved address is not allowed');

    const transport = target.protocol === 'https:' ? https : http;
    const requestOptions = {
      method: init.method || 'GET',
      headers: init.headers || {},
      signal: init.signal,
      lookup: (_hostname, _options, callback) => callback(null, address, family),
    };
    if (target.protocol === 'https:') requestOptions.servername = host;

    return new Promise((resolve, reject) => {
      const request = transport.request(target, requestOptions, response => {
        let buffered = '';
        let received = 0;
        let oversized = false;
        const body = new ReadableStream({
          start(controller) {
            response.on('data', chunk => {
              received += chunk.length;
              if (received > MAX_RESPONSE_BYTES) {
                oversized = true;
                try { controller.error(new Error('Response too large')); } catch (_) {}
                response.destroy();
                return;
              }
              buffered += chunk.toString('utf8');
              try { controller.enqueue(new Uint8Array(chunk)); } catch (_) {}
            });
            response.on('end', () => { try { controller.close(); } catch (_) {} });
            response.on('error', error => { try { controller.error(error); } catch (_) {} });
          },
          cancel() { response.destroy(); },
        });
        resolve({
          status: response.statusCode || 0,
          ok: (response.statusCode || 0) >= 200 && (response.statusCode || 0) < 300,
          headers: response.headers,
          body,
          text: async () => {
            if (oversized) throw new Error('Response too large');
            return buffered;
          },
          json: async () => {
            if (oversized || buffered.length > MAX_JSON_CHARS) throw new Error('Response too large');
            return JSON.parse(buffered);
          },
        });
      });
      request.on('error', reject);
      if (init.body !== undefined) request.write(init.body);
      request.end();
    });
  };
}

module.exports = { createPinnedFetch };
