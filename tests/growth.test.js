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
