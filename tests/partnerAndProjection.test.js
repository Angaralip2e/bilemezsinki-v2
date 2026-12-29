import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';
import { BILEMEZSINKI_REWARD_CATALOG } from '../src/config/rewardCatalog.js';
import { CH_PER_KP, KP_PER_USD } from '../src/services/growthService.js';
import { resolvePartnerTier, recordPartnerReferralActivity } from '../src/services/partnerService.js';
import { getTreasurySummary, recordExternalRevenue } from '../src/services/revenueAndBlockService.js';
import { redeemCatalogReward } from '../src/services/shopRedeemService.js';

test('Adım 10 — Partner API (%3->%7 kademeli komisyon) ve Admin Kâr Projeksiyonu çalışır', async () => {
  const store = createSystemStore();
  const adminKey = 'test-admin-secret-10';
  const server = createAddonServer({ store, adminApiKey: adminKey });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Başlangıç partner durumu (u_demo -> 2 davet -> Bronz %3, pendingCh: 18)
    const init = await fetch(`${base}/api/partner/overview?userId=u_demo`).then(r => r.json());
    assert.equal(init.ok, true);
    assert.equal(init.partner.tier.code, 'BRONZE');
    assert.equal(init.partner.tier.sharePct, 3);
    assert.equal(init.partner.pendingCh, 18);
    assert.equal(resolvePartnerTier(10).sharePct, 5);
    assert.equal(resolvePartnerTier(50).sharePct, 7);

    // 2. Davetli aktivitesi -> gerçek rewarded_video geliri, kasa %65 artışı, pendingCh %7.5 fondan
    const profitBefore = store.treasury.houseNetProfitUsd;
    const act = await fetch(`${base}/api/partner/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'u_demo', actionCount: 5 })
    }).then(r => r.json());
    assert.equal(act.ok, true);
    assert.equal(act.treasury.isSolvent, true);
    assert.ok(store.treasury.houseNetProfitUsd > profitBefore);
    assert.ok(Math.abs((store.treasury.houseNetProfitUsd - profitBefore) - (act.grossUsd * 0.65)) < 0.0001);
    assert.ok(act.partner.pendingCh > 18);

    // 3. Komisyon çekimi -> CH artar, pendingCh 0 olur, ikinci çekim 400
    const chBefore = store.users.get('u_demo').chPoints;
    const expectedClaim = act.partner.pendingCh;
    const claim1 = await fetch(`${base}/api/partner/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(claim1.ok, true);
    assert.equal(claim1.claimedCh, expectedClaim);
    assert.equal(store.users.get('u_demo').chPoints, chBefore + expectedClaim);
    assert.equal(claim1.partner.pendingCh, 0);

    const claim2 = await fetch(`${base}/api/partner/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    });
    assert.equal(claim2.status, 400);

    // 4. Admin Projeksiyon API: anahtarsız 401, doğru anahtarla 200 ve >=%60 net marj
    const unauth = await fetch(`${base}/api/admin/projection?dau=2000&videos=5&sponsors=3`);
    assert.equal(unauth.status, 401);

    const proj = await fetch(`${base}/api/admin/projection?dau=2000&videos=5&sponsors=3`, {
      headers: { 'X-Admin-Key': adminKey }
    }).then(r => r.json());
    assert.equal(proj.ok, true);
    assert.ok(proj.netMarginPct >= 60);
    assert.ok(proj.monthly.ownerNetProfitUsd > 0);
    assert.ok(proj.monthly.chAndPartnerFundUsd > 0);
    assert.equal(Number((proj.monthly.ownerNetProfitUsd * 12).toFixed(2)), proj.annual.ownerNetProfitUsd);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Adım 10 — partnerWallets JSON snapshot kalıcılığında korunur', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-partner-'));
  const snapFile = path.join(tmpDir, 'store.json');

  try {
    const storeA = createSystemStore();
    storeA.partnerWallets.u_demo = {
      pendingCh: 145,
      totalClaimedCh: 300,
      activeInvitedActions: 42,
      lastUpdatedAt: new Date().toISOString()
    };
    saveStoreSnapshot(storeA, snapFile);

    const storeB = createSystemStore();
    storeB.partnerWallets = {};
    const loaded = loadStoreSnapshot(storeB, snapFile);
    assert.equal(loaded, true);
    assert.equal(storeB.partnerWallets.u_demo.pendingCh, 145);
    assert.equal(storeB.partnerWallets.u_demo.totalClaimedCh, 300);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Kasa Zırhı Stres Testi — Altın Partner (%7) kasa kârına dokunmaz, E-Pin CH fonu bitince kilitlenir ve KP->CH arbitrajı 0\'dır', () => {
  // 1. Tüm E-Pin ürünlerinde arbitraj sıfır ve 4x gelir şartı var
  for (const item of BILEMEZSINKI_REWARD_CATALOG) {
    if (item.category === 'epin') {
      assert.ok(item.costCh / CH_PER_KP > item.costUsdt * KP_PER_USD, `${item.id} arbitraj açığı!`);
      assert.ok(item.minGrossRevenueBackedUsd >= item.supplierCostUsd * 4, `${item.id} 4x gelir altında!`);
    }
  }

  // 2. Altın Partner (%7) 50 kez aktivite üretir -> kasa net kârı TAM %65 kalır
  const store = createSystemStore();
  const goldUser = store.users.get('u_demo');
  goldUser.referrals = 60;
  let totalGross = 0;
  for (let i = 0; i < 50; i++) {
    const r = recordPartnerReferralActivity(store, {
      eventId: `gold_stress_${i}`,
      partnerId: 'u_demo',
      actionCount: 20
    });
    totalGross = Number((totalGross + r.grossUsd).toFixed(6));
  }
  const summaryAfterPartner = getTreasurySummary(store);
  assert.equal(summaryAfterPartner.isSolvent, true);
  assert.ok(summaryAfterPartner.houseMarginPct >= 65);
  assert.ok(summaryAfterPartner.chRewardFundUsd >= 0);
  assert.ok(Math.abs(summaryAfterPartner.houseNetProfitUsd - totalGross * 0.65) < 0.001);

  // 3. Kullanıcıya 100.000 CH verilse bile CH fonu bitince E-Pin kilitlenir, kasa kârı eksilmez
  recordExternalRevenue(store, { eventId: 'b2b_epin_seed', channel: 'b2b_sponsor', grossUsd: 20 });
  const lockedProfitBefore = store.treasury.houseNetProfitUsd;
  goldUser.chPoints = 100000;

  let redeemedCount = 0;
  let blockedReason = '';
  for (let i = 0; i < 20; i++) {
    const res = redeemCatalogReward(store, { userId: 'u_demo', rewardId: 'uc_60', paymentMode: 'ch' });
    if (res.ok) {
      redeemedCount += 1;
    } else {
      blockedReason = res.reason;
      break;
    }
  }

  assert.ok(redeemedCount >= 1);
  assert.ok(blockedReason.includes('Kasa koruması'));
  const finalSummary = getTreasurySummary(store);
  assert.equal(finalSummary.isSolvent, true);
  assert.equal(finalSummary.houseNetProfitUsd, lockedProfitBefore);
});
