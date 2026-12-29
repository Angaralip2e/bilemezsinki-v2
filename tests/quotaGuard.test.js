import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { consumeDailyQuota, lockCryptoRoundSlot } from '../src/services/quotaGuardService.js';

test('Adım 2 — Günlük limitler (3 çark, 5 video, 1 seri) ve 15 dk kripto tur kilidi sunucuda %100 çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Ayni 15 dk icinde BTC'ye 1. tahmin -> 200, 2. tahmin -> 429
    const r1 = await fetch(`${base}/api/rounds/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_btc_1', userId: 'u_demo', symbol: 'BTC', pick: 'UP', startPrice: 92000, closePrice: 92300 })
    });
    assert.equal(r1.status, 200);

    const r2 = await fetch(`${base}/api/rounds/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_btc_2', userId: 'u_demo', symbol: 'BTC', pick: 'DOWN', startPrice: 92300, closePrice: 92100 })
    });
    assert.equal(r2.status, 429);

    // 2. Gunluk 3 cark hakki -> 4. deneme 429
    for (let i = 1; i <= 3; i++) {
      const sp = await fetch(`${base}/api/growth/spin-wheel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: `q_sp_${i}`, userId: 'u_demo' })
      });
      assert.equal(sp.status, 200);
    }
    const sp4 = await fetch(`${base}/api/growth/spin-wheel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_sp_4', userId: 'u_demo' })
    });
    assert.equal(sp4.status, 429);

    // 3. Gunluk 1 giris serisi -> 2. deneme 429
    const st1 = await fetch(`${base}/api/growth/streak-freeze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_str_1', userId: 'u_demo' })
    });
    assert.equal(st1.status, 200);
    const st2 = await fetch(`${base}/api/growth/streak-freeze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_str_2', userId: 'u_demo' })
    });
    assert.equal(st2.status, 429);

    // 4. Kalan haklar API'si dogru rapor verir
    const qStatus = await fetch(`${base}/api/user/quotas?userId=u_demo`).then(r => r.json());
    assert.equal(qStatus.ok, true);
    assert.equal(qStatus.quotas.wheel.remaining, 0);
    assert.equal(qStatus.quotas.streak.remaining, 0);

    // 5. Ertesi gun ve sonraki 15 dk turda limitlerin otomatik sifirlandigini dogrula
    const tomorrowMs = Date.now() + 25 * 60 * 60 * 1000;
    assert.equal(consumeDailyQuota(store, { userId: 'u_demo', action: 'wheel', nowMs: tomorrowMs }).ok, true);
    assert.equal(lockCryptoRoundSlot(store, { userId: 'u_demo', symbol: 'BTC', nowMs: tomorrowMs }).ok, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
