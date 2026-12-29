import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';

test('Adım 7 — Profil API: 6 rozet, 4 başlangıç kuponu, PRO ilerleyişi ve kupon kaydı çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Başlangıç profili (u_demo)
    const initRes = await fetch(`${base}/api/user/profile?userId=u_demo`).then(r => r.json());
    assert.equal(initRes.ok, true);
    assert.equal(initRes.profile.badges.length, 6);
    assert.equal(initRes.profile.coupons.length, 4);
    assert.equal(initRes.profile.couponStats.total, 4);
    assert.equal(initRes.profile.couponStats.won, 2);
    assert.equal(initRes.profile.couponStats.shielded, 1);
    assert.equal(initRes.profile.couponStats.lost, 1);
    assert.equal(initRes.profile.couponStats.hitRatePct, 66.7);
    assert.equal(initRes.profile.proProgress.validCount, 3);
    assert.equal(initRes.profile.proProgress.uniqueDays, 3);
    assert.equal(initRes.profile.badges.find(b => b.id === 'first_coupon').unlocked, true);

    // 2. Kazanan yeni kupon oyna -> selections ile kaydedilir, PRO sayacı ve isabet güncellenir
    const playWin = await fetch(`${base}/api/coupons/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_demo',
        eventId: 'evt_win_test_1',
        forceWin: true,
        totalOdds: 2.5,
        selectionCount: 2,
        selections: [
          { matchId: 'm1', title: 'Galatasaray — Fenerbahçe', pick: 'MS 1', odds: 2.05 },
          { matchId: 'm6', title: 'Euro 56 TRY Üstünde Kapanır mı?', pick: 'HAYIR', odds: 1.65 }
        ]
      })
    }).then(r => r.json());

    assert.equal(playWin.ok, true);
    assert.equal(playWin.effectiveStatus, 'WON');
    assert.ok(playWin.coupon);
    assert.equal(playWin.coupon.status, 'WON');
    assert.equal(playWin.coupon.selections.length, 2);

    const afterWin = await fetch(`${base}/api/user/profile?userId=u_demo`).then(r => r.json());
    assert.equal(afterWin.profile.couponStats.total, 5);
    assert.equal(afterWin.profile.couponStats.won, 3);
    assert.equal(afterWin.profile.couponStats.hitRatePct, 75);
    assert.equal(afterWin.profile.proProgress.validCount, 4);

    // 3. Yeni kullanıcıda Kalkan Ustası rozeti başlangıçta kilitli, korumalı kuponla açılır
    const freshBefore = await fetch(`${base}/api/user/profile?userId=u_fresh_badge`).then(r => r.json());
    assert.equal(freshBefore.profile.badges.find(b => b.id === 'shield_master').unlocked, false);
    assert.equal(freshBefore.profile.badges.find(b => b.id === 'first_coupon').unlocked, false);

    const playShield = await fetch(`${base}/api/coupons/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_fresh_badge',
        eventId: 'evt_shield_test_1',
        forceWin: false,
        shieldedByVideo: true,
        totalOdds: 3.1,
        selectionCount: 2,
        selections: [
          { matchId: 'm3', title: 'Fenerbahçe Beko — Real Madrid', pick: 'MS 2', odds: 1.95 }
        ]
      })
    }).then(r => r.json());

    assert.equal(playShield.ok, true);
    assert.equal(playShield.effectiveStatus, 'SHIELDED');
    assert.equal(playShield.coupon.status, 'SHIELDED');

    const freshAfter = await fetch(`${base}/api/user/profile?userId=u_fresh_badge`).then(r => r.json());
    assert.equal(freshAfter.profile.badges.find(b => b.id === 'shield_master').unlocked, true);
    assert.equal(freshAfter.profile.badges.find(b => b.id === 'first_coupon').unlocked, true);
    assert.equal(freshAfter.profile.couponStats.shielded, 1);

    // 4. Kullanıcı adı güncelleme: geçerli 200, 1 karakterlik geçersiz 400, kupon oynanınca korunur
    const badName = await fetch(`${base}/api/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', username: 'A' })
    });
    assert.equal(badName.status, 400);

    const okName = await fetch(`${base}/api/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', username: 'KeremTahmin' })
    }).then(r => r.json());
    assert.equal(okName.ok, true);
    assert.equal(okName.username, 'KeremTahmin');

    await fetch(`${base}/api/coupons/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', eventId: 'evt_keep_name', forceWin: true, totalOdds: 1.5 })
    });
    const afterNamePlay = await fetch(`${base}/api/user/profile?userId=u_demo`).then(r => r.json());
    assert.equal(afterNamePlay.profile.username, 'KeremTahmin');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Adım 7 — userCoupons JSON snapshot kalıcılığında korunur', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-profile-'));
  const snapFile = path.join(tmpDir, 'store.json');

  try {
    const storeA = createSystemStore();
    storeA.userCoupons.unshift({
      id: 'cpn_persist_1',
      eventId: 'evt_persist_1',
      userId: 'u_demo',
      status: 'WON',
      totalOdds: 2.2,
      selectionCount: 1,
      selections: [{ matchId: 'm1', title: 'Test Maç', pick: 'MS 1', odds: 2.2 }],
      selectionKeys: ['m1:MS 1'],
      shieldedByVideo: false,
      gainedPower: 220,
      gainedCh: 88,
      settledAt: new Date().toISOString(),
      ts: new Date().toISOString()
    });
    saveStoreSnapshot(storeA, snapFile);

    const storeB = createSystemStore();
    storeB.userCoupons = [];
    const loaded = loadStoreSnapshot(storeB, snapFile);
    assert.equal(loaded, true);
    assert.equal(storeB.userCoupons.length, storeA.userCoupons.length);
    assert.equal(storeB.userCoupons[0].id, 'cpn_persist_1');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
