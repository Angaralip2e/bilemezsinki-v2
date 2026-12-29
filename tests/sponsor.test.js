import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('B2B Reklamveren Motoru: Canlı Medya Kiti, %55 Kasa Kârı ve CTR/CPA Performans Raporu çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Canli Medya Kiti & Telif-Temiz Sertifikasi + Gercekci CPVA Paketleri
    const mk = await fetch(`${base}/api/sponsors/media-kit`).then(r => r.json());
    assert.equal(mk.ok, true);
    assert.ok(mk.mediaKit.copyrightPolicy.includes('ZERO_THIRD_PARTY_LOGOS'));
    assert.equal(mk.mediaKit.unitPriceUsd, 0.05);
    assert.equal(mk.mediaKit.guarantees.length, 4);
    assert.equal(mk.mediaKit.packages.length, 3);
    assert.equal(mk.mediaKit.packages[0].minBudgetUsd, 100);
    assert.equal(mk.mediaKit.packages[0].guaranteedActions, 2000);

    // 2. Pesin B2B Sponsorluk Kampanyasi ($1000 -> $650 net kasa kari, $175 KP blok havuzu, $75 CH/Partner fonu, $100 rezerv)
    const created = await fetch(`${base}/api/sponsors/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'b2b_derbi_1',
        brandName: 'NovaTech',
        title: 'NovaTech Derbi Özel Tahmin Gecesi',
        campaignType: 'DERBY_NIGHT',
        budgetUsd: 1000,
        targetActions: 100
      })
    }).then(r => r.json());
    assert.equal(created.ok, true);
    assert.equal(created.revenueSplit.houseProfitPart, 650);
    assert.equal(created.revenueSplit.globalPoolPart, 175);
    assert.equal(created.revenueSplit.chFundPart, 75);

    const cid = created.campaign.campaignId;

    // 3. Gosterim, Tiklama ve Dogrulanmis Kullanici Aksiyonu (tekil kullanici korumali)
    await fetch(`${base}/api/sponsors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: cid, actionType: 'IMPRESSION' })
    });
    await fetch(`${base}/api/sponsors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: cid, actionType: 'CLICK' })
    });
    const act1 = await fetch(`${base}/api/sponsors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: cid, userId: 'u_demo', actionType: 'VERIFIED_ACTION' })
    }).then(r => r.json());
    assert.equal(act1.ok, true);
    assert.equal(act1.campaign.verifiedActions, 1);

    // Ayni kullanici ikinci kez sayilmaz
    const actDup = await fetch(`${base}/api/sponsors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: cid, userId: 'u_demo', actionType: 'VERIFIED_ACTION' })
    }).then(r => r.json());
    assert.equal(actDup.duplicateUserAction, true);

    // 4. Reklamveren Canli CTR/CPA Raporu
    const rep = await fetch(`${base}/api/sponsors/report?campaignId=${cid}`).then(r => r.json());
    assert.equal(rep.ok, true);
    assert.equal(rep.report.ctrPct, 100);
    assert.equal(rep.report.verifiedActions, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
