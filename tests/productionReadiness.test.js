import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('Adım 5 — Canlıya çıkış: /api/health sağlık kontrolü, SVG görseller ve otomatik blok zamanlayıcısı çalışır', async () => {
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

    // 2. Projeye özel SVG görselleri doğru MIME tipiyle servis edilir
    for (const svgName of ['hero-arena-banner.svg', 'shop-gaming-pin.svg', 'gift-box-card.svg']) {
      const res = await fetch(`${base}/assets/${svgName}`);
      assert.equal(res.status, 200, `${svgName} 200 dönmeli`);
      assert.ok((res.headers.get('content-type') || '').includes('image/svg+xml'), `${svgName} image/svg+xml olmalı`);
    }

    // 3. public/index.html içinde referans verilen tüm ./assets/ dosyaları diskte mevcut olmalı
    const html = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
    const refs = [...new Set([...html.matchAll(/\.\/assets\/([a-zA-Z0-9._-]+)/g)].map(m => m[1]))];
    assert.ok(refs.length >= 9, 'Tüm ana görseller HTML içinde bağlı olmalı');
    for (const file of refs) {
      assert.equal(fs.existsSync(path.resolve('public/assets', file)), true, `Eksik görsel: ${file}`);
    }

    // 4. Otomatik zamanlayici acilis havuzundan blok dagitir
    await new Promise(resolve => setTimeout(resolve, 95));
    assert.ok(store.blockNumber > initialBlock, 'Zamanlayıcı otomatik blok dağıtmalı');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
