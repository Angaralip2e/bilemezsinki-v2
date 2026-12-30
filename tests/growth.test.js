import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('Sanal KP->CH çevrimi, Günlük Çark, Seri Kurtarma, %25 Partner Referans, Klan Savaşı ve GET / arayüzü çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. GET / statik web arayuzu
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.ok(html.includes('BİLEMEZSİNKİ 2.0'));

    // 2. Health icinde kpMode=virtual ve db.schemaExists=true
    const health = await fetch(`${base}/api/health`).then(r => r.json());
    assert.equal(health.kpMode, 'virtual');
    assert.equal(health.db.schemaExists, true);

    // 3. Sanal KP -> CH cevrimi (u_demo baslangicta $0.65 = 65 KP)
    const conv = await fetch(`${base}/api/growth/convert-kp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', kpAmount: 25 })
    }).then(r => r.json());
    assert.equal(conv.ok, true);
    assert.equal(conv.kpBurned, 25);
    assert.equal(conv.gainedCh, 250);
    assert.equal(conv.remainingKp, 40);

    // 4. Gunluk Cark + Seri Kurtarma (odullu video kasaya gelir yazar)
    const spin = await fetch(`${base}/api/growth/spin-wheel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'spin_1', userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(spin.ok, true);
    assert.ok(spin.prize);

    const freeze = await fetch(`${base}/api/growth/streak-freeze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'frz_1', userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(freeze.ok, true);
    assert.equal(freeze.newStreakDays, 6);

    // 5. Partner Referans + Klan Savasi
    const ref = await fetch(`${base}/api/growth/referral`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'u_demo', referredUserId: 'u_yeni_1' })
    }).then(r => r.json());
    assert.equal(ref.ok, true);
    assert.equal(ref.link.revSharePct, 3);

    const clans = await fetch(`${base}/api/growth/clans`).then(r => r.json());
    assert.equal(clans.ok, true);
    assert.equal(clans.clans.length, 3);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
import { DAILY_WHEEL_PRIZES, spinDailyWheel } from '../src/services/growthService.js';

test('8 dilimli Gunluk Sans Carki agirliklari, <=1.5 CH beklenen maliyet ve %65 net kasa kari korunur', () => {
  assert.equal(DAILY_WHEEL_PRIZES.length, 8);
  const totalWeight = DAILY_WHEEL_PRIZES.reduce((s, p) => s + p.weight, 0);
  assert.equal(Number(totalWeight.toFixed(2)), 100);

  assert.ok(DAILY_WHEEL_PRIZES.some(p => p.type === 'CH' && p.amount === 50 && p.tier === 'jackpot'));
  assert.ok(DAILY_WHEEL_PRIZES.some(p => p.type === 'GP' && p.amount === 250));
  assert.ok(DAILY_WHEEL_PRIZES.some(p => p.type === 'TICKET' && p.amount === 1));
  assert.ok(DAILY_WHEEL_PRIZES.some(p => p.type === 'OC' && p.amount === 10));

  const expectedCh = DAILY_WHEEL_PRIZES
    .filter(p => p.type === 'CH')
    .reduce((s, p) => s + (p.amount * p.weight) / 100, 0);
  assert.ok(expectedCh <= 1.5, `Expected CH too high: ${expectedCh}`);

  const store = createSystemStore();
  for (let i = 0; i < 12; i++) {
    const res = spinDailyWheel(store, { eventId: `w_ev_${i}`, userId: 'u_wheel_test' });
    assert.equal(res.ok, true);
    assert.equal(typeof res.sliceIndex, 'number');
    assert.ok(res.sliceIndex >= 0 && res.sliceIndex < 8);
    assert.equal(res.prize.sliceIndex, res.sliceIndex);
  }
  const marginPct = (store.treasury.houseNetProfitUsd / store.treasury.grossRevenueUsd) * 100;
  assert.equal(Number(marginPct.toFixed(1)), 65.0);
});
