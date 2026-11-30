'use strict';

// Reproducible, local-only benchmark for the AI manager. No real provider,
// no API key and no external network access. Run with:
//   node --expose-gc scripts/ai-benchmark.js

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AIStorage } = require('../lib/ai/ai-storage');
const { AIManager } = require('../lib/ai/ai-manager');

const ROUNDS = Number(process.env.AI_BENCH_ROUNDS || 20);
const CHUNKS = Number(process.env.AI_BENCH_CHUNKS || 40);
const PIECE = 'x'.repeat(80);

function mockElectron() {
  return {
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptToString: value => 'enc:' + Buffer.from(value, 'utf8').toString('base64'),
      decryptString: value => Buffer.from(String(value).slice(4), 'base64').toString('utf8'),
    },
  };
}

function finish(server) {
  return new Promise(resolve => server.close(resolve));
}

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url.includes('/cut/')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: PIECE } }] }) + '\n\n');
      setTimeout(() => res.destroy(), 5);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    let sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed) { clearInterval(timer); return; }
      if (sent >= CHUNKS) {
        clearInterval(timer);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      sent += 1;
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: PIECE } }] }) + '\n\n');
    }, 1);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astarix-ai-bench-'));

  const startedAt = process.hrtime.bigint();
  const storage = new AIStorage({ electron: mockElectron(), userDataDir: dir });
  const manager = new AIManager({
    storage,
    dns: { lookup: async () => [{ address: '127.0.0.1', family: 4 }] },
  });
  const startupMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  await manager.configure({ enabled: true, endpoint: base + '/v1', model: 'bench-model', timeoutMs: 10000, allowLocal: true });

  if (global.gc) global.gc();
  const heapBefore = process.memoryUsage().heapUsed;
  const streamStart = Date.now();
  let chars = 0;
  for (let i = 0; i < ROUNDS; i += 1) {
    const result = await manager.chat({
      requestId: 'bench-' + i, mode: 'ask', messages: [{ role: 'user', content: 'go' }],
    }, {});
    if (!result.ok) throw new Error('Benchmark chat failed: ' + result.error);
    chars += PIECE.length * CHUNKS;
  }
  const streamMs = Date.now() - streamStart;
  if (global.gc) global.gc();
  const heapAfter = process.memoryUsage().heapUsed;

  const cancelStart = Date.now();
  for (let i = 0; i < ROUNDS; i += 1) {
    const pending = manager.chat({
      requestId: 'cancel-' + i, mode: 'ask', messages: [{ role: 'user', content: 'go' }],
    }, {});
    await new Promise(resolve => setTimeout(resolve, 2));
    manager.cancel('cancel-' + i);
    await pending;
  }
  const cancelMs = Date.now() - cancelStart;

  const cutStart = Date.now();
  await manager.providers.update(manager.providers.activeId(), { endpoint: base + '/cut/v1' });
  manager.sync();
  const cut = await manager.chat({
    requestId: 'bench-cut', mode: 'ask', messages: [{ role: 'user', content: 'go' }],
  }, {});
  const cutMs = Date.now() - cutStart;

  const output = {
    rounds: ROUNDS,
    chunksPerRound: CHUNKS,
    startupMs: Number(startupMs.toFixed(2)),
    streamTotalMs: streamMs,
    streamCharsPerSecond: Math.round(chars / (streamMs / 1000)),
    heapDeltaMB: Number(((heapAfter - heapBefore) / 1048576).toFixed(2)),
    controllersAfterStream: manager.controllers.size,
    cancelTotalMs: cancelMs,
    controllersAfterCancel: manager.controllers.size,
    midStreamDisconnect: { ok: cut.ok, error: cut.error || null, elapsedMs: cutMs },
    node: process.version,
    gcEnabled: !!global.gc,
  };
  console.log(JSON.stringify(output, null, 2));
  await finish(server);
  fs.rmSync(dir, { recursive: true, force: true });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
