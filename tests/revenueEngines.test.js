import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSystemStore } from '../src/db/store.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';
import { signWebhookPayload } from '../src/addonEngine.js';
import { signRewardedAdProof } from '../src/services/antiCheatService.js';
import { createAddonServer } from '../src/server.js';

test('Faz 6 — Yuksek CPA Partner motoru, Geo-Router (US vs TR), Hold ve Chargeback calisir', async () => {
  const store = createSystemStore();
  const cpaSecret = 'cpa_secret_test_99';
  const server = createAddonServer({ store, cpaSecret });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const geoUs = await (await fetch(`${base}/api/geo/profile?country=US`)).json();
    const geoTr = await (await fetch(`${base}/api/geo/profile?country=TR`)).json();
    assert.equal(geoUs.profile.tier, 'TIER_1');
    assert.equal(geoUs.profile.providerOrder[0], 'BitLabs');
    assert.equal(geoTr.profile.tier, 'TIER_TR');
    assert.ok(geoUs.offers[0].effectiveGrossUsd > geoTr.offers[0].effectiveGrossUsd);

    const clickRes = await (await fetch(`${base}/api/cpa/click`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', offerId: 'cpa_vpn_pro', country: 'US' })
    })).json();
    assert.equal(clickRes.ok, true);
    assert.ok(clickRes.click.clickId.startsWith('cpa_'));

    // Gecersiz imza -> 401
    assert.equal((await fetch(`${base}/api/postback/cpa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cpa-signature': 'bad' },
      body: JSON.stringify({ clickId: clickRes.click.clickId, transactionId: 'tx_cpa_1' })
    })).status, 401);

    // Bilinmeyen clickId -> 404
    const unknownBody = JSON.stringify({ clickId: 'cpa_unknown', transactionId: 'tx_cpa_x' });
    assert.equal((await fetch(`${base}/api/postback/cpa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cpa-signature': signWebhookPayload(unknownBody, cpaSecret) },
      body: unknownBody
    })).status, 404);

    // Gecerli COMPLETED -> $18.00 -> %60 ($10.80) kasa net kar + 30g Hold
    const startHouse = store.treasury.houseNetProfitUsd;
    const okPayload = JSON.stringify({ clickId: clickRes.click.clickId, transactionId: 'tx_cpa_1', status: 'COMPLETED' });
    const conv = await (await fetch(`${base}/api/postback/cpa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cpa-signature': signWebhookPayload(okPayload, cpaSecret) },
      body: okPayload
    })).json();
    assert.equal(conv.ok, true);
    assert.equal(conv.holdDays, 30);
    assert.equal(Number((store.treasury.houseNetProfitUsd - startHouse).toFixed(4)), 10.8);

    // CHARGEBACK -> Hold'dan geri alinir
    const cbPayload = JSON.stringify({ clickId: clickRes.click.clickId, transactionId: 'tx_cpa_1', status: 'CHARGEBACK' });
    const cb = await (await fetch(`${base}/api/postback/cpa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cpa-signature': signWebhookPayload(cbPayload, cpaSecret) },
      body: cbPayload
    })).json();
    assert.equal(cb.ok, true);
    assert.equal(cb.fromHold, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 6 — Sifir maliyetli Kozmetik CH yakim magazasi, gunluk mini cekilis ve equip toggle', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const startCh = store.users.get('u_demo').chPoints;
    const startFund = store.treasury.chRewardFundUsd;

    const mini = await (await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'daily_mini_raffle', paymentMode: 'ch' })
    })).json();
    assert.equal(mini.ok, true);
    assert.equal(mini.redemption.supplierCostUsd, 0);

    const frame = await (await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'cos_frame_gold', paymentMode: 'ch' })
    })).json();
    assert.equal(frame.ok, true);
    assert.equal(frame.equippedCosmetics.frame, 'gold');

    // Tekrar alim engeli
    const dup = await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'cos_frame_gold', paymentMode: 'ch' })
    });
    assert.equal(dup.status, 400);

    const title = await (await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'cos_title_kahin', paymentMode: 'ch' })
    })).json();
    assert.equal(title.ok, true);
    assert.equal(store.users.get('u_demo').chPoints, startCh - 25 - 350 - 450);
    assert.equal(store.treasury.chRewardFundUsd, startFund);

    const prof = await (await fetch(`${base}/api/user/profile?userId=u_demo`)).json();
    assert.equal(prof.profile.equippedCosmetics.title, 'Derbi Kahini');

    const st = await (await fetch(`${base}/api/state?userId=u_demo`)).json();
    const myRank = st.ranking.ranked.find(r => r.userId === 'u_demo');
    assert.equal(myRank.equippedCosmetics.frame, 'gold');

    // Equip toggle (cikar -> tekrar tak)
    const unEq = await (await fetch(`${base}/api/user/cosmetics/equip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', rewardId: 'cos_frame_gold' })
    })).json();
    assert.equal(unEq.ok, true);
    assert.equal(unEq.equipped, false);
    assert.equal(unEq.equippedCosmetics.frame, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 6 — 2 yeni dogal video kilidi (sinyal acma & video cekilis bileti) + SSV korumasi', async () => {
  const store = createSystemStore();
  const adSsvSecret = 'ssv_phase6_secret';
  const server = createAddonServer({ store, adSsvSecret });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // Sahte SSV proof -> 403
    assert.equal((await fetch(`${base}/api/growth/unlock-signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', symbol: 'BTC' })
    })).status, 403);

    const ts = Math.floor(Date.now() / 1000);
    const proof1 = signRewardedAdProof({ userId: 'u_demo', action: 'unlock_signal', nonce: 'n_sig_1', timestamp: ts }, adSsvSecret);
    const okSig = await (await fetch(`${base}/api/growth/unlock-signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', symbol: 'BTC', adProofToken: proof1 })
    })).json();
    assert.equal(okSig.ok, true);
    assert.ok(okSig.signalUnlockedUntil > Date.now());
    assert.equal(okSig.revenueSplit.houseProfitPart, 0.00975);

    const proof2 = signRewardedAdProof({ userId: 'u_r3', action: 'video_raffle', nonce: 'n_raf_1', timestamp: ts }, adSsvSecret);
    const okRaf = await (await fetch(`${base}/api/growth/video-raffle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_r3', adProofToken: proof2 })
    })).json();
    assert.equal(okRaf.ok, true);
    assert.equal(okRaf.ticket.supplierCostUsd, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 6 — Canli sponsor rapor sayfasi (/sponsor-rapor), PWA dosyalari ve snapshot kaliciligi', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const mf = await fetch(`${base}/manifest.json`);
    assert.equal(mf.status, 200);
    assert.equal((await mf.json()).short_name, 'Bilemezsinki');

    const sw = await fetch(`${base}/sw.js`);
    assert.equal(sw.status, 200);

    const created = await (await fetch(`${base}/api/sponsors/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brandName: 'AtlasMarka', title: 'Derbi Ozel', budgetUsd: 300, targetActions: 6000 })
    })).json();
    assert.equal(created.ok, true);
    const tok = created.campaign.shareToken;
    assert.ok(tok && tok.length >= 16);

    await fetch(`${base}/api/sponsors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: created.campaign.campaignId, actionType: 'IMPRESSION' })
    });
    await fetch(`${base}/api/sponsors/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaignId: created.campaign.campaignId, userId: 'u_demo', actionType: 'VERIFIED_ACTION' })
    });

    const pubJson = await (await fetch(`${base}/api/sponsors/public-report?token=${tok}`)).json();
    assert.equal(pubJson.ok, true);
    assert.equal(pubJson.report.brandName, 'AtlasMarka');
    assert.equal(pubJson.report.uniqueUserCount, 1);

    const pubHtmlResp = await fetch(`${base}/sponsor-rapor?token=${tok}`);
    assert.equal(pubHtmlResp.status, 200);
    assert.equal(pubHtmlResp.headers.get('x-frame-options'), 'DENY');
    const pubHtml = await pubHtmlResp.text();
    assert.ok(pubHtml.includes('AtlasMarka'));
    assert.ok(pubHtml.includes('ZERO_THIRD_PARTY_LOGOS'));

    assert.equal((await fetch(`${base}/sponsor-rapor?token=bad_token`)).status, 404);
    assert.equal((await fetch(`${base}/api/sponsors/public-report?token=bad_token`)).status, 404);

    // JSON Snapshot kalicilik kontrolu (sponsorCampaigns + cpaClicks)
    store.cpaClicks.push({ clickId: 'cpa_snap_1', userId: 'u_demo', offerId: 'cpa_vpn_pro', status: 'CLICKED' });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-p6-'));
    try {
      const fp = path.join(tmpDir, 'snap.json');
      saveStoreSnapshot(store, fp);
      const s2 = createSystemStore();
      loadStoreSnapshot(s2, fp);
      assert.equal(s2.cpaClicks.length, 1);
      assert.equal(s2.sponsorCampaigns.size, 1);
      const restored = s2.sponsorCampaigns.get(created.campaign.campaignId);
      assert.equal(restored.uniqueUsers instanceof Set, true);
      assert.equal(restored.uniqueUsers.has('u_demo'), true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
