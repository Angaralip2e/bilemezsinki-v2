import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';

test('Adım 9 — Bülten API: 10 zengin etkinlik, kategori sayacı, Türkçe arama, sıralama ve favori alarmı çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Tüm bülten (10 etkinlik)
    const all = await fetch(`${base}/api/bulletin?userId=u_demo`).then(r => r.json());
    assert.equal(all.ok, true);
    assert.equal(all.totalCount, 10);
    assert.equal(all.matches.length, 10);
    assert.equal(all.categoryCounts.Futbol, 3);
    assert.equal(all.categoryCounts.Son1Saat, 4);
    for (const m of all.matches) {
      assert.ok(m.statLine && m.statLine.length > 5);
      assert.ok(Array.isArray(m.homeForm) && m.homeForm.length >= 4);
      assert.ok(Number(m.participants) > 0);
    }

    // 2. Kategori, Türkçe arama ve sıralama
    const fut = await fetch(`${base}/api/bulletin?category=Futbol`).then(r => r.json());
    assert.equal(fut.matches.length, 3);

    const soon = await fetch(`${base}/api/bulletin?category=Son1Saat`).then(r => r.json());
    assert.equal(soon.matches.length, 4);

    const altin = await fetch(`${base}/api/bulletin?q=${encodeURIComponent('altın')}`).then(r => r.json());
    assert.equal(altin.matches.length, 1);
    assert.equal(altin.matches[0].id, 'm10');

    const valo = await fetch(`${base}/api/bulletin?q=valorant`).then(r => r.json());
    assert.equal(valo.matches.length, 1);
    assert.equal(valo.matches[0].id, 'm5');

    const closing = await fetch(`${base}/api/bulletin?sort=closing`).then(r => r.json());
    assert.equal(closing.matches[0].id, 'm5'); // 19 dk kaldı

    const odds = await fetch(`${base}/api/bulletin?sort=odds`).then(r => r.json());
    assert.equal(odds.matches[0].maxOdds, 3.6); // m1 X 3.60

    // 3. Kapanış alarmı aç -> hem alarm hem favori aktif olur; tekrar bas -> alarm kapanır
    const almOn = await fetch(`${base}/api/bulletin/alarm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', matchId: 'm10' })
    }).then(r => r.json());
    assert.equal(almOn.ok, true);
    assert.equal(almOn.hasAlarm, true);
    assert.equal(almOn.isFavorite, true);
    assert.ok(almOn.favoriteIds.includes('m10'));

    const almOff = await fetch(`${base}/api/bulletin/alarm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', matchId: 'm10' })
    }).then(r => r.json());
    assert.equal(almOff.ok, true);
    assert.equal(almOff.hasAlarm, false);

    // 4. Geçersiz matchId -> 400
    const bad = await fetch(`${base}/api/bulletin/alarm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', matchId: 'invalid_999' })
    });
    assert.equal(bad.status, 400);

    // 5. Favori toggle
    const favToggle = await fetch(`${base}/api/bulletin/favorite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', matchId: 'm10' })
    }).then(r => r.json());
    assert.equal(favToggle.ok, true);
    assert.equal(favToggle.isFavorite, false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Adım 9 — userFavorites ve userAlarms JSON snapshot kalıcılığında korunur', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-bulletin-'));
  const snapFile = path.join(tmpDir, 'store.json');

  try {
    const storeA = createSystemStore();
    storeA.userFavorites = { u_demo: ['m1', 'm10'] };
    storeA.userAlarms = { u_demo: ['m1', 'm5'] };
    saveStoreSnapshot(storeA, snapFile);

    const storeB = createSystemStore();
    storeB.userFavorites = {};
    storeB.userAlarms = {};
    const loaded = loadStoreSnapshot(storeB, snapFile);
    assert.equal(loaded, true);
    assert.deepEqual(storeB.userFavorites.u_demo, ['m1', 'm10']);
    assert.deepEqual(storeB.userAlarms.u_demo, ['m1', 'm5']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
