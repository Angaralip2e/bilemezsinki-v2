import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore, getActivityMultiplier } from '../src/db/store.js';
import { signWebhookPayload } from '../src/addonEngine.js';
import { createAddonServer } from '../src/server.js';
import { createBlockScheduler } from '../src/services/schedulerService.js';

test('Tek Senaryo (Sırbistan Onaylı): KYC, Offerwall S2S + Chargeback, AML, Aktiflik Sönümleme, Blok Zamanlayıcısı ve 10Y Audit Zinciri', async () => {
  const store = createSystemStore();
  const offerwallSecret = 'ow_live_secret';
  const server = createAddonServer({ store, offerwallSecret, requireKycForWithdraw: true });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Haftalik Aktiflik Sonumlemesi testi
    const now = Date.now();
    assert.equal(getActivityMultiplier({ lastActiveAt: new Date(now - 10 * 3600 * 1000).toISOString() }, now), 1.0);
    assert.equal(getActivityMultiplier({ lastActiveAt: new Date(now - 96 * 3600 * 1000).toISOString() }, now), 0.5);
    assert.equal(getActivityMultiplier({ lastActiveAt: new Date(now - 200 * 3600 * 1000).toISOString() }, now), 0.0);

    // 2. KYC olmadan cekim engellenmeli (403)
    const noKyc = await fetch(`${base}/api/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', amountUsd: 1.0, destination: '0x111111111111' })
    });
    assert.equal(noKyc.status, 403);

    // 3. 18 yas alti KYC reddedilmeli (400)
    const underAge = await fetch(`${base}/api/kyc/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', birthDate: '2012-03-01', countryCode: 'RS' })
    });
    assert.equal(underAge.status, 400);

    // 4. +18 KYC onayi
    const okKyc = await fetch(`${base}/api/kyc/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', birthDate: '1994-07-20', countryCode: 'RS' })
    }).then(r => r.json());
    assert.equal(okKyc.ok, true);
    assert.equal(okKyc.kycStatus, 'VERIFIED');

    // 5. Offerwall S2S Postback (COMPLETED + CHARGEBACK)
    const owPayload = JSON.stringify({
      transactionId: 'tx_9001',
      userId: 'u_demo',
      provider: 'BitLabs',
      grossUsd: 5.0,
      status: 'COMPLETED',
      offerTitle: 'RPG Level 10'
    });
    const owSig = signWebhookPayload(owPayload, offerwallSecret);
    const owRes = await fetch(`${base}/api/postback/offerwall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Offerwall-Signature': owSig },
      body: owPayload
    }).then(r => r.json());
    assert.equal(owRes.ok, true);
    assert.equal(owRes.record.houseProfitPart, 3.0); // %60 kasa net kar

    const cbPayload = JSON.stringify({
      transactionId: 'tx_9001',
      userId: 'u_demo',
      provider: 'BitLabs',
      grossUsd: 5.0,
      status: 'CHARGEBACK'
    });
    const cbSig = signWebhookPayload(cbPayload, offerwallSecret);
    const cbRes = await fetch(`${base}/api/postback/offerwall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Offerwall-Signature': cbSig },
      body: cbPayload
    }).then(r => r.json());
    assert.equal(cbRes.ok, true);
    assert.equal(cbRes.action, 'CHARGEBACK_APPLIED');

    // 6. 10 Dakikalik Otomatik Blok Zamanlayicisi (runOnce)
    const scheduler = createBlockScheduler(store, { maxRatioOfPending: 0.5 });
    const schedRes = scheduler.runOnce();
    assert.equal(schedRes.ok, true);
    assert.ok(schedRes.block.distributedUsd > 0);

    // 7. Coklu hesap ayni cihaz AML bayragi kontrolu
    // Ilk cekim u_pro1 ile cihaz kaydi olusturur
    const wd1 = await fetch(`${base}/api/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_pro1',
        amountUsd: 1.0,
        destination: '0xaaaaaaaaaaaa',
        deviceFingerprint: 'shared_device_xyz'
      })
    });
    assert.equal(wd1.status, 200);

    // Ikinci farkli hesap ayni cihazla cekim denerse AML bayragi (403)
    const wd2 = await fetch(`${base}/api/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_demo',
        amountUsd: 1.0,
        destination: '0xbbbbbbbbbbbb',
        deviceFingerprint: 'shared_device_xyz'
      })
    });
    assert.equal(wd2.status, 403);

    // 8. Admin APML Uyum Raporu & 10 Yillik Audit Hash Zinciri Dogrulamasi
    const apml = await fetch(`${base}/api/admin/apml-report`).then(r => r.json());
    assert.equal(apml.ok, true);
    assert.equal(apml.report.retentionPolicyYears, 10);
    assert.equal(apml.report.auditChain.valid, true);
    assert.ok(apml.report.auditChain.count >= 5);
    assert.ok(apml.report.amlFlagsOpen >= 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
