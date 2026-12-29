import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('Adım 5 — Canlıya çıkış: /api/health sağlık kontrolü ve otomatik blok zamanlayıcısı çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({
    store,
    autoStartScheduler: true,
    blockIntervalMs: 35
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const initialBlock = store.blockNumber;

    // 1. /api/health endpoint testi
    const health = await fetch(`${base}/api/health`).then(r => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.status, 'healthy');
    assert.equal(health.schedulerActive, true);
    assert.equal(health.kpMode, 'virtual');

    // 2. Otomatik zamanlayici acilis havuzundan blok dagitir
    await new Promise(resolve => setTimeout(resolve, 95));
    assert.ok(store.blockNumber > initialBlock, 'Zamanlayıcı otomatik blok dağıtmalı');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
