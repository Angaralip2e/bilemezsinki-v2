import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { signWebhookPayload } from '../src/addonEngine.js';
import { createAddonServer } from '../src/server.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';
import { releaseMaturedHolds, resolveOfferwallHoldDays } from '../src/services/escrowHoldService.js';
import { maskEpinCode } from '../src/services/epinVaultService.js';
import { createBlockScheduler } from '../src/services/schedulerService.js';
import { recordExternalRevenue } from '../src/services/revenueAndBlockService.js';

test('Faz 1 — Offerwall 14-30 gun Hold kilidi, Chargeback korumasi ve otomatik/admin serbest birakma calisir', async () => {
  assert.equal(resolveOfferwallHoldDays(1.5), 0);
  assert.equal(resolveOfferwallHoldDays(2.0), 14);
  assert.equal(resolveOfferwallHoldDays(4.99), 14);
  assert.equal(resolveOfferwallHoldDays(5.0), 30);

  const store = createSystemStore();
  const offerwallSecret = 'ow_hold_secret';
  const adminKey = 'adm_hold_secret';
  const server = createAddonServer({ store, offerwallSecret, adminApiKey: adminKey });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const startAvail = store.users.get('u_demo').usdtAvailable;
    const startPend = store.users.get('u_demo').usdtPending;

    // 1. $3.50 COMPLETED -> 14 gun Hold (usdtPending'e gider, usdtAvailable degismez)
    const p1 = JSON.stringify({
      transactionId: 'tx_hold_1',
      userId: 'u_demo',
      provider: 'BitLabs',
      grossUsd: 3.5,
      status: 'COMPLETED',
      offerTitle: 'RPG Lv12'
    });
    const r1 = await fetch(`${base}/api/postback/offerwall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Offerwall-Signature': signWebhookPayload(p1, offerwallSecret) },
      body: p1
    }).then(r => r.json());
    assert.equal(r1.ok, true);
    assert.equal(r1.holdDays, 14);
    assert.ok(r1.hold);
    assert.equal(store.users.get('u_demo').usdtAvailable, startAvail);
    assert.ok(store.users.get('u_demo').usdtPending > startPend);

    // Kullanici ve Admin Hold listeleri
    const uHolds = await fetch(`${base}/api/user/holds?userId=u_demo`).then(r => r.json());
    assert.equal(uHolds.activeHolds.length, 1);
    const admUnauth = await fetch(`${base}/api/admin/holds`);
    assert.equal(admUnauth.status, 401);
    const admHolds = await fetch(`${base}/api/admin/holds`, { headers: { 'X-Admin-Key': adminKey } }).then(r => r.json());
    assert.equal(admHolds.activeCount, 1);

    // 2. CHARGEBACK -> dogrudan Hold'dan duser, usdtAvailable dokunulmadan kalir!
    const cb1 = JSON.stringify({
      transactionId: 'tx_hold_1',
      userId: 'u_demo',
      provider: 'BitLabs',
      grossUsd: 3.5,
      status: 'CHARGEBACK'
    });
    const cbRes = await fetch(`${base}/api/postback/offerwall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Offerwall-Signature': signWebhookPayload(cb1, offerwallSecret) },
      body: cb1
    }).then(r => r.json());
    assert.equal(cbRes.ok, true);
    assert.equal(cbRes.fromHold, true);
    assert.equal(store.users.get('u_demo').usdtAvailable, startAvail);
    assert.equal(store.users.get('u_demo').usdtPending, startPend);

    // 3. $6.00 COMPLETED -> 30 gun Hold -> Admin release ve Scheduler otomatik release
    const p2 = JSON.stringify({
      transactionId: 'tx_hold_2',
      userId: 'u_demo',
      provider: 'Torox',
      grossUsd: 6.0,
      status: 'COMPLETED',
      offerTitle: 'Strategy Lv20'
    });
    const r2 = await fetch(`${base}/api/postback/offerwall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Offerwall-Signature': signWebhookPayload(p2, offerwallSecret) },
      body: p2
    }).then(r => r.json());
    assert.equal(r2.holdDays, 30);
    const holdAmt2 = r2.hold.amountUsd;

    // Vadesi gelmemis -> scheduler cozmez
    const schedEarly = createBlockScheduler(store);
    const earlyRes = schedEarly.runOnce();
    assert.equal(earlyRes.holdsReleased.releasedCount, 0);

    // Admin force release -> usdtPending'den usdtAvailable'a gecer + audit log
    const availBeforeRel = store.users.get('u_demo').usdtAvailable;
    const relRes = await fetch(`${base}/api/admin/holds/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify({ holdId: r2.hold.id, force: true })
    }).then(r => r.json());
    assert.equal(relRes.ok, true);
    assert.equal(relRes.releasedCount, 1);
    assert.ok(Math.abs(store.users.get('u_demo').usdtAvailable - (availBeforeRel + holdAmt2)) < 0.0001);
    assert.ok(store.auditChain.some(e => e.eventType === 'OFFERWALL_HOLD_RELEASED'));

    // Vadesi gelmis hold'un releaseMaturedHolds ile otomatik cozumu
    const p3 = JSON.stringify({
      transactionId: 'tx_hold_3',
      userId: 'u_demo',
      provider: 'Torox',
      grossUsd: 3.0,
      status: 'COMPLETED',
      offerTitle: 'Survey Pack'
    });
    const r3 = await fetch(`${base}/api/postback/offerwall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Offerwall-Signature': signWebhookPayload(p3, offerwallSecret) },
      body: p3
    }).then(r => r.json());
    const relFuture = releaseMaturedHolds(store, { nowMs: Date.now() + 15 * 86400000 });
    assert.equal(relFuture.releasedCount, 1);
    assert.equal(relFuture.releasedHolds[0].id, r3.hold.id);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 1 — E-Pin Kod Stok Kasasi: admin yetki, tekrar engeli, FIFO teslim, maskeli audit ve stok 0 kilidi calisir', async () => {
  assert.equal(maskEpinCode('REAL-UC60-9999-ZX42'), '****-ZX42');

  const store = createSystemStore();
  // Seed dis gelir + CH fonu yeterli olsun
  recordExternalRevenue(store, { eventId: 'vault_seed_rev', channel: 'b2b_sponsor', grossUsd: 100 });
  store.epinVault = []; // temiz stokla basla
  store.users.get('u_demo').chPoints = 5000;

  const adminKey = 'adm_vault_secret';
  const server = createAddonServer({ store, adminApiKey: adminKey });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Admin yetkisiz 401
    assert.equal((await fetch(`${base}/api/admin/epin-vault`)).status, 401);
    assert.equal((await fetch(`${base}/api/admin/epin-vault/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rewardId: 'uc_60', rawCodes: 'CODE-1111' })
    })).status, 401);

    // 2. Stok 0 iken redeem engellenmeli ve CH / fon dusmemeli!
    const chBeforeFail = store.users.get('u_demo').chPoints;
    const fundBeforeFail = store.treasury.chRewardFundUsd;
    const failRes = await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'uc_60', paymentMode: 'ch' })
    }).then(r => r.json());
    assert.equal(failRes.ok, false);
    assert.equal(failRes.outOfStock, true);
    assert.equal(store.users.get('u_demo').chPoints, chBeforeFail);
    assert.equal(store.treasury.chRewardFundUsd, fundBeforeFail);

    // 3. Admin toplu import (tekrar eden kod atlanir)
    const imp = await fetch(`${base}/api/admin/epin-vault/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify({
        rewardId: 'uc_60',
        rawCodes: 'LIVE-UC-AAAA-1001\nLIVE-UC-AAAA-1001\nLIVE-UC-BBBB-2002',
        batchNote: 'Test Tedarik'
      })
    }).then(r => r.json());
    assert.equal(imp.ok, true);
    assert.equal(imp.importedCount, 2);
    assert.equal(imp.skippedDuplicates, 1);

    const cat = await fetch(`${base}/api/shop/catalog`).then(r => r.json());
    assert.equal(cat.stockCounts.uc_60, 2);

    // 4. Redeem -> FIFO ilk kodu teslim eder, audit logda ham kod YOK, maskeli kod VAR
    const okRedeem = await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'uc_60', paymentMode: 'ch' })
    }).then(r => r.json());
    assert.equal(okRedeem.ok, true);
    assert.equal(okRedeem.redemption.deliveredCode, 'LIVE-UC-AAAA-1001');
    assert.equal(okRedeem.redemption.maskedCode, '****-1001');
    assert.equal(okRedeem.stockRemaining, 1);

    const inbox = await fetch(`${base}/api/user/codes?userId=u_demo`).then(r => r.json());
    assert.equal(inbox.codes.length, 1);
    assert.equal(inbox.codes[0].code, 'LIVE-UC-AAAA-1001');

    const auditJson = JSON.stringify(store.auditChain);
    assert.equal(auditJson.includes('LIVE-UC-AAAA-1001'), false);
    assert.equal(auditJson.includes('****-1001'), true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 1 — escrowHolds ve epinVault JSON snapshot kaliciliginda korunur', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-faz1-'));
  const snapFile = path.join(tmpDir, 'store.json');

  try {
    const storeA = createSystemStore();
    storeA.escrowHolds.push({
      id: 'hold_snap_1',
      transactionId: 'tx_snap',
      userId: 'u_demo',
      grossUsd: 4.0,
      amountUsd: 0.54,
      kpAmount: 54,
      holdDays: 14,
      status: 'HELD',
      createdAt: new Date().toISOString(),
      releaseAt: new Date(Date.now() + 14 * 86400000).toISOString()
    });
    storeA.epinVault.push({
      id: 'pin_snap_1',
      rewardId: 'uc_60',
      code: 'SNAP-UC60-7777',
      batchNote: 'Snap Test',
      status: 'AVAILABLE',
      addedAt: new Date().toISOString()
    });
    saveStoreSnapshot(storeA, snapFile);

    const storeB = createSystemStore();
    storeB.escrowHolds = [];
    storeB.epinVault = [];
    assert.equal(loadStoreSnapshot(storeB, snapFile), true);
    assert.equal(storeB.escrowHolds.length, 1);
    assert.equal(storeB.escrowHolds[0].id, 'hold_snap_1');
    assert.ok(storeB.epinVault.some(p => p.code === 'SNAP-UC60-7777'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
