import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { loadStoreSnapshot, saveStoreSnapshot } from '../src/db/persistence.js';

test('Adım 8 — Turnuva API: katılım, 2x video derbi tahmini, viral davet ve $0.05 CPVA sponsor sorusu çalışır', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Aktif turnuva görünümü
    const init = await fetch(`${base}/api/tournaments/active?userId=u_demo`).then(r => r.json());
    assert.equal(init.ok, true);
    assert.equal(init.tournament.derbies.length, 3);
    assert.equal(init.tournament.leaderboard.length, 4);
    assert.equal(init.tournament.joined, false);
    assert.equal(init.tournament.sponsorQuestion.cpvaUsd, 0.05);

    const startPower = store.users.get('u_demo').basePower;
    const startCh = store.users.get('u_demo').chPoints;
    const startRefs = store.users.get('u_demo').referrals;

    // 2. İlk katılım +25 GP, tekrar katılım alreadyJoined: true (0 GP)
    const join1 = await fetch(`${base}/api/tournaments/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(join1.ok, true);
    assert.equal(join1.alreadyJoined, false);
    assert.equal(join1.gainedPower, 25);
    assert.equal(store.users.get('u_demo').basePower, startPower + 25);

    const join2 = await fetch(`${base}/api/tournaments/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(join2.alreadyJoined, true);
    assert.equal(join2.gainedPower, 0);

    // 3. 2x Video Boost derbi tahmini -> $0.03 rewarded_video (+$0.015 net kâr), 2 kat puan, ikinci tahmin 400
    const profitBeforeVideo = store.treasury.houseNetProfitUsd;
    const pick1 = await fetch(`${base}/api/tournaments/pick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_demo',
        derbyId: 'derby_fb_gs',
        pick: 'KG Var',
        use2xVideoBoost: true
      })
    }).then(r => r.json());
    assert.equal(pick1.ok, true);
    assert.equal(pick1.boosted, true);
    assert.equal(pick1.pointsEarned, 360);
    assert.equal(pick1.gainedPower, 60);
    assert.equal(pick1.gainedCh, 15);
    assert.ok(Math.abs((store.treasury.houseNetProfitUsd - profitBeforeVideo) - 0.015) < 0.0001);
    assert.equal(pick1.treasury.isSolvent, true);

    const pickDup = await fetch(`${base}/api/tournaments/pick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'u_demo',
        derbyId: 'derby_fb_gs',
        pick: 'MS 1'
      })
    });
    assert.equal(pickDup.status, 400);

    // 4. Viral derbi daveti -> referrals +1, +80 GP, +120 TP, +20 CH ve sıralama yükselişi
    const inv = await fetch(`${base}/api/tournaments/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', invitedHandle: 'arkadas_derbi_1' })
    }).then(r => r.json());
    assert.equal(inv.ok, true);
    assert.equal(inv.pointsEarned, 120);
    assert.equal(inv.gainedPower, 80);
    assert.equal(inv.gainedCh, 20);
    assert.equal(store.users.get('u_demo').referrals, startRefs + 1);
    assert.equal(inv.overview.myPoints, 480);

    // 5. Sponsorlu derbi sorusu -> $0.05 b2b_sponsor (%55 kasa net kârı = +$0.0275), +100 TP, +25 CH, tekrarında 400
    const profitBeforeSponsor = store.treasury.houseNetProfitUsd;
    const sq1 = await fetch(`${base}/api/tournaments/sponsor-bonus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', answer: 'İlk Yarı' })
    }).then(r => r.json());
    assert.equal(sq1.ok, true);
    assert.equal(sq1.pointsEarned, 100);
    assert.equal(sq1.gainedCh, 25);
    assert.equal(sq1.gainedPower, 35);
    assert.ok(Math.abs((store.treasury.houseNetProfitUsd - profitBeforeSponsor) - 0.0275) < 0.0001);
    assert.equal(sq1.overview.myPoints, 580);
    assert.equal(sq1.overview.myRank, 2); // GoaldirMaster(640) -> u_demo(580) -> BTC_Kahini(520)
    assert.equal(store.users.get('u_demo').chPoints, startCh + 15 + 20 + 25);

    const sqDup = await fetch(`${base}/api/tournaments/sponsor-bonus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', answer: 'Gol Olmaz' })
    });
    assert.equal(sqDup.status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Adım 8 — store.tournament JSON snapshot kalıcılığında korunur', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tourn-'));
  const snapFile = path.join(tmpDir, 'store.json');

  try {
    const storeA = createSystemStore();
    storeA.tournament.userPicks['u_demo:derby_btc_close'] = {
      userId: 'u_demo',
      derbyId: 'derby_btc_close',
      pick: 'ÜSTÜ',
      boosted: true,
      pointsEarned: 400,
      ts: new Date().toISOString()
    };
    saveStoreSnapshot(storeA, snapFile);

    const storeB = createSystemStore();
    storeB.tournament = null;
    const loaded = loadStoreSnapshot(storeB, snapFile);
    assert.equal(loaded, true);
    assert.equal(storeB.tournament.userPicks['u_demo:derby_btc_close'].pointsEarned, 400);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
