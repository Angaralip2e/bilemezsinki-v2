import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { consumeDailyQuota, lockCryptoRoundSlot } from '../src/services/quotaGuardService.js';

test('Adım 2 — Günlük limitler (5 çark, 15 video, 1 seri), 2 dk ban koruması ve 15 dk kripto tur kilidi çalışır', async () => {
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

    // 2. 2 dakika reklam ban korumasi: 1. cark -> 200, hemen 1 sn sonra 2. cark -> 429
    const sp1 = await fetch(`${base}/api/growth/spin-wheel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_sp_1', userId: 'u_demo' })
    });
    assert.equal(sp1.status, 200);

    const spFast = await fetch(`${base}/api/growth/spin-wheel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'q_sp_fast', userId: 'u_demo' })
    });
    assert.equal(spFast.status, 429);

    // 3. Gunluk 5 cark ve 15 video ust limiti (deterministik TR ogle zamani, gece yarisi sinirindan bagimsiz)
    const t0 = Date.parse('2026-06-15T09:00:00Z');
    for (let i = 1; i <= 5; i++) {
      const ok = consumeDailyQuota(store, { userId: 'u_quota_unit', action: 'wheel', nowMs: t0 + i * 3 * 60 * 1000 });
      assert.equal(ok.ok, true);
    }
    const overWheel = consumeDailyQuota(store, { userId: 'u_quota_unit', action: 'wheel', nowMs: t0 + 20 * 60 * 1000 });
    assert.equal(overWheel.ok, false);

    for (let i = 1; i <= 15; i++) {
      const ok = consumeDailyQuota(store, { userId: 'u_quota_unit', action: 'video', nowMs: t0 + i * 3 * 60 * 1000 });
      assert.equal(ok.ok, true);
    }
    const overVideo = consumeDailyQuota(store, { userId: 'u_quota_unit', action: 'video', nowMs: t0 + 60 * 60 * 1000 });
    assert.equal(overVideo.ok, false);

    // 4. Gunluk 1 giris serisi -> 2. deneme 429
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

    // 5. Ertesi gun limitlerin otomatik sifirlandigini dogrula
    const tomorrowMs = t0 + 25 * 60 * 60 * 1000;
    assert.equal(consumeDailyQuota(store, { userId: 'u_quota_unit', action: 'wheel', nowMs: tomorrowMs }).ok, true);
    assert.equal(lockCryptoRoundSlot(store, { userId: 'u_demo', symbol: 'BTC', nowMs: Date.now() + 25 * 60 * 60 * 1000 }).ok, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
