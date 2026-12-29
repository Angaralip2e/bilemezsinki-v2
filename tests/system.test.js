import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { signWebhookPayload } from '../src/addonEngine.js';
import { createAddonServer } from '../src/server.js';

test('Uçtan uca sistem: Tüm modüller birbirine bağlı çalışır ve kasa her zaman >=%50 net marjla artıda kalır', async () => {
  const secret = 'test_secret_key';
  const store = createSystemStore();
  const server = createAddonServer({ store, webhookSecret: secret });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & widget.js
    const health = await fetch(`${base}/api/health`).then(r => r.json());
    assert.equal(health.ok, true);
    assert.equal(health.isSolvent, true);

    const widgetRes = await fetch(`${base}/widget.js`);
    assert.equal(widgetRes.status, 200);
    assert.ok((await widgetRes.text()).includes('bs-crypto-addon'));

    // 2. Offerwall dis gelir + Idempotency kontrolu
    const revBody = {
      eventId: 'ow_evt_1',
      channel: 'offerwall',
      grossUsd: 10.0,
      userId: 'u_demo',
      directOfferwallBonus: true,
      note: 'Mobil oyun gorevi'
    };
    const r1 = await fetch(`${base}/api/revenue/record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(revBody)
    }).then(r => r.json());
    assert.equal(r1.duplicate, false);
    assert.equal(r1.record.houseProfitPart, 6.0); // %60 kasa net kari

    const r2 = await fetch(`${base}/api/revenue/record`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(revBody)
    }).then(r => r.json());
    assert.equal(r2.duplicate, true); // Cift islem engellendi

    // 3. 7/24 Kripto turu + 2x Turbo (reklam geliri + 2x guc)
    const roundRes = await fetch(`${base}/api/rounds/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'rnd_1',
        userId: 'u_demo',
        symbol: 'BTC',
        pick: 'UP',
        startPrice: 92000,
        closePrice: 92500,
        use2xTurbo: true,
        turboSource: 'rewarded_video'
      })
    }).then(r => r.json());
    assert.equal(roundRes.ok, true);
    assert.equal(roundRes.gainedPower, 280);
    assert.equal(roundRes.turboApplied, true);

    // 4. Kopya Kupon (PRO Tahminciye +35 GP, kopyalayana +25 GP + reklam geliri)
    const copyRes = await fetch(`${base}/api/copy-coupon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'cp_1', userId: 'u_demo', copyCouponId: 'cc_1' })
    }).then(r => r.json());
    assert.equal(copyRes.ok, true);
    assert.equal(copyRes.copierGain, 25);
    assert.equal(copyRes.authorRoyaltyGain, 35);

    // 5. Webhook imza korumasi (imzasiz -> 401, imzali -> 200)
    const whPayload = JSON.stringify({
      eventId: 'wh_1',
      userId: 'u_demo',
      username: 'Sen (Oyuncu)',
      status: 'LOST',
      totalOdds: 5.0,
      selectionCount: 4,
      isProPredictor: true,
      dailyStreakDays: 6,
      shieldedByVideo: true
    });
    const badWh = await fetch(`${base}/api/webhook/coupon-settled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bilemezsinki-Signature': 'sahte' },
      body: whPayload
    });
    assert.equal(badWh.status, 401);

    const validSig = signWebhookPayload(whPayload, secret);
    const okWh = await fetch(`${base}/api/webhook/coupon-settled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bilemezsinki-Signature': validSig },
      body: whPayload
    }).then(r => r.json());
    assert.equal(okWh.ok, true);
    assert.equal(okWh.effectiveStatus, 'SHIELDED');
    assert.equal(okWh.gainedPower, 85);

    // 6. Tek kuresel blok dagitimi + Kasa kâr marji kontrolu
    const blkRes = await fetch(`${base}/api/blocks/distribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }).then(r => r.json());
    assert.equal(blkRes.ok, true);
    assert.ok(blkRes.block.distributedUsd > 0);
    assert.equal(blkRes.treasury.isSolvent, true);
    assert.ok(blkRes.treasury.houseMarginPct >= 60);

    // 7. +18 KYC dogrulamasi + Lisansli payout cekim talebi ($1.00+)
    const kycOk = await fetch(`${base}/api/kyc/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', birthDate: '1996-05-14', countryCode: 'RS' })
    }).then(r => r.json());
    assert.equal(kycOk.ok, true);

    const wdRes = await fetch(`${base}/api/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_demo',
        amountUsd: 1.5,
        provider: 'Licensed-L2-Payout',
        destination: '0x1234567890abcdef',
        deviceFingerprint: 'dev_fp_demo_1'
      })
    }).then(r => r.json());
    assert.equal(wdRes.ok, true);
    assert.equal(wdRes.withdrawal.status, 'QUEUED_FOR_LICENSED_PROVIDER');

    // 8. bilemezsinki /shop katalogu: PUBG 60 UC (1250 CH, 4x kasa + CH fonu) ve Cekilis Bileti (50 CH)
    const cat = await fetch(`${base}/api/shop/catalog`).then(r => r.json());
    assert.equal(cat.ok, true);
    assert.ok(cat.items.some(i => i.id === 'uc_60' && i.costCh === 1250));

    const ucRes = await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'uc_60', paymentMode: 'ch' })
    }).then(r => r.json());
    assert.equal(ucRes.ok, true);
    assert.equal(ucRes.redemption.status, 'DELIVERED_DIGITAL_CODE');
    assert.equal(ucRes.redemption.guaranteedHouseProfitUsd, 2.4);

    const tktRes = await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'raffle_ticket', paymentMode: 'ch' })
    }).then(r => r.json());
    assert.equal(tktRes.ok, true);
    assert.equal(tktRes.redemption.status, 'ISSUED_RAFFLE_TICKET');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
