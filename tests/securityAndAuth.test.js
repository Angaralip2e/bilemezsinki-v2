import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { createPgSnapshotAdapter } from '../src/db/pgAdapter.js';
import { serializeStoreState, hydrateStoreState } from '../src/db/persistence.js';
import { signBilemezsinkiSsoPayload } from '../src/services/authService.js';
import { signRewardedAdProof, trackDeviceAndIp } from '../src/services/antiCheatService.js';

test('Faz 2 — Gercek Auth (scrypt + Bearer), Logout iptali, SSO anti-replay ve Hesap Taklidi (Spoofing) engeli calisir', async () => {
  const store = createSystemStore();
  const ssoSecret = 'sso_test_secret';
  const jwtSecret = 'jwt_test_secret';
  const adminKey = 'adm_sec_key';
  const server = createAddonServer({
    store,
    ssoSecret,
    jwtSecret,
    adminApiKey: adminKey,
    requireAuth: true,
    strictSecurity: true
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Oturumsuz korumali uclar 401 doner
    assert.equal((await fetch(`${base}/api/coupons/play`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(`${base}/api/shop/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);

    // 2. Kayit (scrypt hash, sifre < 8 reddedilir, duplicate email reddedilir)
    const weak = await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@test.com', username: 'Ali', password: '123' })
    });
    assert.equal(weak.status, 400);

    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Fingerprint': 'dev_ali_1' },
      body: JSON.stringify({ email: 'ali@test.com', username: 'AliTest', password: 'StrongPassword123!' })
    }).then(r => r.json());
    assert.equal(reg.ok, true);
    assert.ok(reg.token);
    assert.equal(store.authCredentials['ali@test.com'].passwordHash.includes('StrongPassword123!'), false);

    const dup = await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ALI@test.com', username: 'Ali2', password: 'StrongPassword123!' })
    });
    assert.equal(dup.status, 400);

    // 3. Login: yanlis sifre 401, dogru sifre 200
    assert.equal((await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ali@test.com', password: 'wrong' })
    })).status, 401);

    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ali@test.com', password: 'StrongPassword123!' })
    }).then(r => r.json());
    assert.equal(login.ok, true);
    const token = login.token;

    // 4. Hesap Taklidi (Spoofing) engeli: baska userId gonderse bile kendi hesabi guncellenir!
    const proNameBefore = store.users.get('u_pro1').username;
    await fetch(`${base}/api/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ userId: 'u_pro1', username: 'HackedName' })
    });
    assert.equal(store.users.get('u_pro1').username, proNameBefore);
    assert.equal(store.users.get(login.user.id).username, 'HackedName');

    // 5. strictSecurity: sahte gelir / partner aktivitesi / sponsor / blok uclari normal kullaniciya 401!
    for (const ep of ['/api/revenue/record', '/api/partner/activity', '/api/sponsors/campaigns', '/api/blocks/distribute']) {
      const r = await fetch(`${base}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ grossUsd: 9999, channel: 'offerwall', actionCount: 50 })
      });
      assert.equal(r.status, 401, `${ep} must be admin-only in strictSecurity!`);
    }

    // 6. Asiri oran (99999) 50.0'a kirpilir
    const cpn = await fetch(`${base}/api/coupons/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ totalOdds: 99999, selectionCount: 99, forceWin: true })
    }).then(r => r.json());
    assert.equal(cpn.ok, true);
    assert.equal(cpn.coupon.totalOdds, 50);
    assert.equal(cpn.coupon.selectionCount, 15);

    // 7. Logout -> token iptal edilir (401)
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);

    // 8. bilemezsinki.com HMAC-SHA256 SSO: eski ts 401, sahte imza 401, gecerli 200
    const nowSec = Math.floor(Date.now() / 1000);
    const oldTs = nowSec - 600;
    const oldSig = signBilemezsinkiSsoPayload({ externalUserId: '777', username: 'AnaSite', email: 'm@bs.com', timestamp: oldTs }, ssoSecret);
    assert.equal((await fetch(`${base}/api/auth/sso/bilemezsinki`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalUserId: '777', username: 'AnaSite', email: 'm@bs.com', timestamp: oldTs, signature: oldSig })
    })).status, 401);

    const badSso = await fetch(`${base}/api/auth/sso/bilemezsinki`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalUserId: '777', username: 'AnaSite', email: 'm@bs.com', timestamp: nowSec, signature: 'sahte_imza' })
    });
    assert.equal(badSso.status, 401);

    const goodSig = signBilemezsinkiSsoPayload({ externalUserId: '777', username: 'AnaSite', email: 'm@bs.com', timestamp: nowSec }, ssoSecret);
    const okSso = await fetch(`${base}/api/auth/sso/bilemezsinki`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalUserId: '777', username: 'AnaSite', email: 'm@bs.com', timestamp: nowSec, signature: goodSig })
    }).then(r => r.json());
    assert.equal(okSso.ok, true);
    assert.equal(okSso.user.id, 'bs_777');
    assert.equal(okSso.user.ssoProvider, 'bilemezsinki');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 2 — Turnstile, Reklam SSV Replay engeli, Davet Farmi, Rate Limit, Trust Score ve Ban Kill-Switch calisir', async () => {
  const store = createSystemStore();
  const adSsvSecret = 'ssv_secret_test';
  const adminKey = 'adm_ac_key';
  const mockTurnstileFetch = async (_url, opts) => ({
    json: async () => ({ success: String(opts.body).includes('response=valid_turn_tok') })
  });

  const server = createAddonServer({
    store,
    adminApiKey: adminKey,
    strictSecurity: true,
    turnstileSecret: 'turn_secret_test',
    turnstileFetch: mockTurnstileFetch,
    adSsvSecret,
    rateLimitGeneral: 20,
    rateLimitSensitive: 15
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Turnstile: eksik/gecersiz 403, gecerli 200
    assert.equal((await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bot@x.com', username: 'Bot1', password: 'StrongPassword123!' })
    })).status, 403);

    const regOk = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Fingerprint': 'shared_farm_fp' },
      body: JSON.stringify({ email: 'real@x.com', username: 'RealUser', password: 'StrongPassword123!', turnstileToken: 'valid_turn_tok' })
    }).then(r => r.json());
    assert.equal(regOk.ok, true);

    // 2. Odullu Reklam SSV Proof + Anti-Replay
    assert.equal((await fetch(`${base}/api/growth/watch-video`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: regOk.user.id })
    })).status, 403);

    const nowSec = Math.floor(Date.now() / 1000);
    const proof = signRewardedAdProof({ userId: regOk.user.id, action: 'watch_video', nonce: 'once_1234', timestamp: nowSec }, adSsvSecret);
    const vidOk = await fetch(`${base}/api/growth/watch-video`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: regOk.user.id, adProofToken: proof })
    });
    assert.equal(vidOk.status, 200);

    // Ayni SSV proof tekrar kullanilirsa 403 (REPLAY engellendi!)
    const vidReplay = await fetch(`${base}/api/growth/watch-video`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: regOk.user.id, adProofToken: proof })
    });
    assert.equal(vidReplay.status, 403);

    // 3. Ayni cihaz & ayni IP davet farmi -> 403; gunluk >5 davet -> 429
    const sameDev = await fetch(`${base}/api/growth/referral`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'u_demo', referredUserId: 'f1', partnerDevice: 'fp_same', referredDevice: 'fp_same' })
    });
    assert.equal(sameDev.status, 403);

    const sameIp = await fetch(`${base}/api/growth/referral`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'u_demo', referredUserId: 'f2', partnerIp: '203.0.113.10', referredIp: '203.0.113.10' })
    });
    assert.equal(sameIp.status, 403);

    for (let i = 1; i <= 5; i++) {
      const okRef = await fetch(`${base}/api/growth/referral`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ partnerId: 'u_demo', referredUserId: `clean_ref_${i}`, partnerDevice: 'p_dev', referredDevice: `r_dev_${i}` })
      });
      assert.equal(okRef.status, 200);
    }
    const overCap = await fetch(`${base}/api/growth/referral`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnerId: 'u_demo', referredUserId: 'clean_ref_6', partnerDevice: 'p_dev', referredDevice: 'r_dev_6' })
    });
    assert.equal(overCap.status, 429);

    // 4. Dusuk guven skoru (multi-device) -> E-Pin redeem 403
    trackDeviceAndIp(store, { userId: 'u_other_acc', deviceFingerprint: 'shared_farm_fp', ipAddress: '198.51.100.5' });
    const lowTrustRedeem = await fetch(`${base}/api/shop/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regOk.token}` },
      body: JSON.stringify({ rewardId: 'uc_60', paymentMode: 'ch', turnstileToken: 'valid_turn_tok' })
    });
    assert.equal(lowTrustRedeem.status, 403);

    // 5. Admin Ban Kill-Switch + Security Overview
    assert.equal((await fetch(`${base}/api/admin/security`)).status, 401);
    const secOv = await fetch(`${base}/api/admin/security`, { headers: { 'X-Admin-Key': adminKey } }).then(r => r.json());
    assert.equal(secOv.ok, true);
    assert.ok(secOv.blockedCount >= 3);

    await fetch(`${base}/api/admin/security/ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify({ userId: regOk.user.id, banned: true, reason: 'Farm tespit edildi' })
    });
    const bannedReq = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${regOk.token}` } });
    assert.equal(bannedReq.status, 403);

    // 6. Rate Limiter: 15 hassas istek asildiginda HTTP 429 donmeli
    let hit429 = false;
    for (let i = 0; i < 4; i++) {
      const rlRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@x.com', password: 'wrong' })
      });
      if (rlRes.status === 429) { hit429 = true; break; }
    }
    assert.equal(hit429, true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Faz 2 — PostgreSQL Snapshot Adaptoru schema.sql, saveSnapshot ve loadSnapshot dongusunu calistirir', async () => {
  const executed = [];
  const fakeDb = new Map();
  const mockClient = {
    async query(sql, params = []) {
      executed.push(sql);
      if (sql.includes('INSERT INTO system_snapshots')) {
        fakeDb.set(params[0], params[1]);
        return { rowCount: 1 };
      }
      if (sql.includes('SELECT payload_json FROM system_snapshots')) {
        return fakeDb.has(params[0]) ? { rows: [{ payload_json: fakeDb.get(params[0]) }] } : { rows: [] };
      }
      return { rows: [] };
    }
  };

  const adapter = createPgSnapshotAdapter({ client: mockClient });
  await adapter.ensureSchema();
  assert.ok(executed[0].includes('auth_credentials'));
  assert.ok(executed[0].includes('epin_vault'));
  assert.ok(executed[0].includes('escrow_holds'));
  assert.ok(executed[0].includes('system_snapshots'));

  const storeA = createSystemStore();
  storeA.authCredentials['pg@test.com'] = { userId: 'u_demo', passwordHash: 'salt:hash', provider: 'local' };
  storeA.security.usedAdNonces.add('nonce_pg_1');
  await adapter.saveSnapshot(serializeStoreState(storeA));

  const loadedRaw = await adapter.loadSnapshot();
  const storeB = createSystemStore();
  storeB.authCredentials = {};
  storeB.security.usedAdNonces = new Set();
  assert.equal(hydrateStoreState(storeB, loadedRaw), true);
  assert.equal(storeB.authCredentials['pg@test.com'].userId, 'u_demo');
  assert.equal(storeB.security.usedAdNonces.has('nonce_pg_1'), true);
});
