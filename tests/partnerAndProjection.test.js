import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';

test('Adım 10 — Partner API (%15->%25 kademeli komisyon) ve Admin Kâr Projeksiyonu çalışır', async () => {
  const store = createSystemStore();
  const adminKey = 'test-admin-secret-10';
  const server = createAddonServer({ store, adminApiKey: adminKey });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Başlangıç partner durumu (u_demo -> 2 davet -> Bronz %15, pendingCh: 65)
    const init = await fetch(`${base}/api/partner/overview?userId=u_demo`).then(r => r.json());
    assert.equal(init.ok, true);
    assert.equal(init.partner.tier.code, 'BRONZE');
    assert.equal(init.partner.tier.sharePct, 15);
    assert.equal(init.partner.pendingCh, 65);

    // 2. Davetli aktivitesi -> gerçek rewarded_video geliri, kasa artışı, pendingCh artışı
    const profitBefore = store.treasury.houseNetProfitUsd;
    const act = await fetch(`${base}/api/partner/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'u_demo', actionCount: 5 })
    }).then(r => r.json());
    assert.equal(act.ok, true);
    assert.equal(act.treasury.isSolvent, true);
    assert.ok(store.treasury.houseNetProfitUsd > profitBefore);
    assert.ok(act.partner.pendingCh > 65);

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

    // 4. Admin Projeksiyon API: anahtarsız 401, doğru anahtarla 200 ve >=%50 net marj
    const unauth = await fetch(`${base}/api/admin/projection?dau=2000&videos=5&sponsors=3`);
    assert.equal(unauth.status, 401);

    const proj = await fetch(`${base}/api/admin/projection?dau=2000&videos=5&sponsors=3`, {
      headers: { 'X-Admin-Key': adminKey }
    }).then(r => r.json());
    assert.equal(proj.ok, true);
    assert.ok(proj.netMarginPct >= 50);
    assert.ok(proj.monthly.ownerNetProfitUsd > 0);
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
