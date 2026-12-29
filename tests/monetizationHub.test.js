import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('Kazanç Merkezi: Tüm gelir kanalları bağlı, 4 günlük görev tamamlanınca +50 CH bonus verir ve Admin kanal kırılımını görür', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store, adminApiKey: 'gizli-patron-99' });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Normal kullanici Kazanc Merkezini gorur ama adminChannelBreakdown gizlidir
    const ov1 = await fetch(`${base}/api/monetization/overview?userId=u_demo`).then(r => r.json());
    assert.equal(ov1.ok, true);
    assert.equal(ov1.methods.length, 6);
    assert.equal(ov1.dailyBonusReady, false);
    assert.equal(ov1.adminChannelBreakdown, undefined);

    // 2. 4 gunluk gorevi gercek API uzerinden tamamla (Video, Cark, Kripto, Kupon)
    await fetch(`${base}/api/growth/watch-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    });
    await fetch(`${base}/api/growth/spin-wheel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'mh_wh_1', userId: 'u_demo' })
    });
    await fetch(`${base}/api/rounds/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'mh_cr_1', userId: 'u_demo', symbol: 'BTC', pick: 'UP', startPrice: 90000, closePrice: 90500, use2xTurbo: true })
    });
    await fetch(`${base}/api/coupons/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', odds: 2.5, selectionCount: 2, useShield: true })
    });

    const ov2 = await fetch(`${base}/api/monetization/overview?userId=u_demo`).then(r => r.json());
    assert.equal(ov2.completedCount, 4);
    assert.equal(ov2.dailyBonusReady, true);

    // 3. +50 CH Gunluk Bonus kutusunu al, ikinci kez alamaz
    const claim1 = await fetch(`${base}/api/monetization/claim-daily-bonus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(claim1.ok, true);
    assert.equal(claim1.gainedCh, 10);

    const claim2 = await fetch(`${base}/api/monetization/claim-daily-bonus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(claim2.ok, false);

    // 4. Admin anahtariyla tum gelir kanallarinin gercek $ kirilimini gor
    const ovAdmin = await fetch(`${base}/api/monetization/overview?userId=u_demo`, {
      headers: { 'X-Admin-Key': 'gizli-patron-99' }
    }).then(r => r.json());
    assert.ok(ovAdmin.adminChannelBreakdown.rewarded_video.grossUsd > 0);
    assert.ok(ovAdmin.adminChannelBreakdown.b2b_sponsor.grossUsd >= 40);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
