import test from 'node:test';
import assert from 'node:assert/strict';
import { createSystemStore } from '../src/db/store.js';
import { createPgSnapshotAdapter } from '../src/db/pgAdapter.js';
import { createAddonServer } from '../src/server.js';
import { signBilemezsinkiSsoPayload } from '../src/services/authService.js';
import { signBitlabsQuery, signCpxHash, signToroxSig } from '../src/services/offerwallProviderAdapters.js';
import { clearSportsFeedCache } from '../src/services/sportsFeedAdapter.js';

function createFakePgClient() {
  const snapshots = new Map();
  let schemaApplied = false;
  return {
    get schemaApplied() { return schemaApplied; },
    async query(sql, params = []) {
      const s = String(sql);
      if (s.includes('CREATE TABLE')) {
        schemaApplied = true;
        return { rows: [] };
      }
      if (s.includes('INSERT INTO system_snapshots')) {
        snapshots.set(params[0], JSON.parse(params[1]));
        return { rows: [] };
      }
      if (s.includes('SELECT payload_json FROM system_snapshots')) {
        const val = snapshots.get(params[0]);
        return { rows: val ? [{ payload_json: val }] : [] };
      }
      return { rows: [] };
    }
  };
}

test('PostgreSQL snapshot yasam dongusu: schema olusturma, otomatik kayit ve sifir sunucudan geri yukleme', async () => {
  const fakeClient = createFakePgClient();
  const adapter1 = createPgSnapshotAdapter({ client: fakeClient, snapshotKey: 'test_primary' });

  const srv1 = createAddonServer({
    store: createSystemStore(),
    adminApiKey: 'adm_pg_test',
    jwtSecret: 'jwt_pg_test',
    pgAdapter: adapter1
  });
  const init1 = await srv1.initPgPersistence();
  assert.equal(init1.ok, true);
  assert.equal(init1.connected, true);
  assert.equal(fakeClient.schemaApplied, true);

  await new Promise(resolve => srv1.listen(0, resolve));
  const base1 = `http://127.0.0.1:${srv1.address().port}`;
  try {
    const h1 = await (await fetch(`${base1}/api/health`)).json();
    assert.equal(h1.db.pgConnected, true);

    const regRes = await (await fetch(`${base1}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pguser@test.com', username: 'PgKahini', password: 'Password123!' })
    })).json();
    assert.equal(regRes.ok, true);
    await srv1.flushPersistence();
  } finally {
    await new Promise(resolve => srv1.close(resolve));
  }

  const adapter2 = createPgSnapshotAdapter({ client: fakeClient, snapshotKey: 'test_primary' });
  const srv2 = createAddonServer({
    store: createSystemStore(),
    adminApiKey: 'adm_pg_test',
    jwtSecret: 'jwt_pg_test'
  });
  const init2 = await srv2.initPgPersistence(adapter2);
  assert.equal(init2.ok, true);
  assert.equal(init2.hydrated, true);

  await new Promise(resolve => srv2.listen(0, resolve));
  const base2 = `http://127.0.0.1:${srv2.address().port}`;
  try {
    const loginRes = await (await fetch(`${base2}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pguser@test.com', password: 'Password123!' })
    })).json();
    assert.equal(loginRes.ok, true);
    assert.equal(loginRes.user.username, 'PgKahini');
  } finally {
    await new Promise(resolve => srv2.close(resolve));
  }
});

test('Bilemezsinki.com CSV/JSON goc koprusu: admin kilidi, dryRun, CH tavani, sifir USD uretimi ve SSO birlesimi', async () => {
  const store = createSystemStore();
  const ssoSecret = 'sso_bridge_secret';
  const adminKey = 'adm_bridge_key';
  const server = createAddonServer({
    store,
    adminApiKey: adminKey,
    ssoSecret,
    jwtSecret: 'jwt_bridge_secret',
    strictSecurity: true
  });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Admin kilidi
    const unauth = await fetch(`${base}/api/admin/bridge/status`);
    assert.equal(unauth.status, 401);

    const unauthImp = await fetch(`${base}/api/admin/bridge/import-users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvText: 'id,username,ch,gp\n77,EskiUye,99999,1500' })
    });
    assert.equal(unauthImp.status, 401);

    // 2. Dry-Run (store degismez)
    const csv = [
      'id;username;email;ch;gp;streak;is_pro',
      '42;KeremEski;kerem@eski.com;99999;3200;12;1',
      '43;AyseEski;ayse@eski.com;450;1100;4;0',
      ';BosId;bad@eski.com;100;100;1;0'
    ].join('\n');

    const dry = await (await fetch(`${base}/api/admin/bridge/import-users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify({ csvText: csv, dryRun: true, maxChPerUser: 5000 })
    })).json();
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.createdCount, 2);
    assert.equal(dry.skippedInvalidCount, 1);
    assert.equal(dry.clampedChUsers, 1);
    assert.equal(dry.totalImportedCh, 5450);
    assert.equal(store.users.has('bs_42'), false);

    // 3. Gercek aktarim
    const grossBefore = store.treasury.grossRevenueUsd;
    const chFundBefore = store.treasury.chRewardFundUsd;
    const commit1 = await (await fetch(`${base}/api/admin/bridge/import-users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify({ csvText: csv, dryRun: false, maxChPerUser: 5000 })
    })).json();
    assert.equal(commit1.ok, true);
    assert.equal(commit1.createdCount, 2);
    assert.equal(store.users.get('bs_42').chPoints, 5000);
    assert.equal(store.users.get('bs_42').usdtAvailable, 0);
    assert.equal(store.treasury.grossRevenueUsd, grossBefore);
    assert.equal(store.treasury.chRewardFundUsd, chFundBefore);

    // 4. Tekrar aktarimda idempotency (cift ekleme olmaz)
    const commit2 = await (await fetch(`${base}/api/admin/bridge/import-users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify({ csvText: csv, dryRun: false, maxChPerUser: 5000 })
    })).json();
    assert.equal(commit2.updatedCount, 2);
    assert.equal(store.users.get('bs_42').chPoints, 5000);

    // 5. Ayni externalUserId ile SSO girisi -> bs_42 hesabiyla birebir birlesir
    const ts = Math.floor(Date.now() / 1000);
    const sig = signBilemezsinkiSsoPayload({ externalUserId: '42', username: 'KeremEski', email: 'kerem@eski.com', timestamp: ts }, ssoSecret);
    const ssoRes = await (await fetch(`${base}/api/auth/sso/bilemezsinki`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalUserId: '42', username: 'KeremEski', email: 'kerem@eski.com', timestamp: ts, signature: sig })
    })).json();
    assert.equal(ssoRes.ok, true);
    assert.equal(ssoRes.user.id, 'bs_42');
    assert.equal(ssoRes.user.chPoints, 5000);
    assert.equal(ssoRes.user.basePower, 3200);

    // 6. Gecmis kupon idempotent aktarimi
    const cpnPayload = {
      rows: [
        { id: 'c101', userId: '42', status: 'WON', totalOdds: 3.4, gainedPower: 180, selections: [{ matchId: 'm1', pick: 'MS 1', odds: 2.05 }] },
        { id: 'c101', userId: '42', status: 'WON', totalOdds: 3.4, gainedPower: 180 }
      ]
    };
    const cpnRes = await (await fetch(`${base}/api/admin/bridge/import-coupons`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
      body: JSON.stringify(cpnPayload)
    })).json();
    assert.equal(cpnRes.ok, true);
    assert.equal(cpnRes.importedCount, 1);
    assert.equal(cpnRes.duplicateCount, 1);

    const statusRes = await (await fetch(`${base}/api/admin/bridge/status`, {
      headers: { 'X-Admin-Key': adminKey }
    })).json();
    assert.equal(statusRes.syncedUsersCount, 2);
    assert.equal(statusRes.legacyCouponsCount, 1);
    assert.ok(statusRes.endpoints.offerwallBitlabsUrl.endsWith('/api/postback/bitlabs'));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('BitLabs, CPX Research ve Torox GET S2S postback adaptorleri: 503/401, %60 net kar, Hold ve Chargeback', async () => {
  const storeNoKey = createSystemStore();
  const srvNoKey = createAddonServer({ store: storeNoKey });
  await new Promise(resolve => srvNoKey.listen(0, resolve));
  const baseNoKey = `http://127.0.0.1:${srvNoKey.address().port}`;
  try {
    assert.equal((await fetch(`${baseNoKey}/api/postback/bitlabs?uid=u_demo&tx=t1&raw=3`)).status, 503);
    assert.equal((await fetch(`${baseNoKey}/api/postback/cpx?user_id=u_demo&trans_id=t2&amount_usd=3`)).status, 503);
    assert.equal((await fetch(`${baseNoKey}/api/postback/torox?user_id=u_demo&oid=t3&payout=3`)).status, 503);
  } finally {
    await new Promise(resolve => srvNoKey.close(resolve));
  }

  const store = createSystemStore();
  const server = createAddonServer({
    store,
    bitlabsSecret: 'bl_secret_test',
    cpxSecret: 'cpx_secret_test',
    toroxSecret: 'tx_secret_test',
    offerwallSecret: 'ow_internal_secret'
  });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const startHouse = store.treasury.houseNetProfitUsd;

    // BitLabs gecersiz imza -> 401
    assert.equal((await fetch(`${base}/api/postback/bitlabs?uid=u_demo&tx=bl1&raw=3.00&hash=deadbeef`)).status, 401);

    // BitLabs gecerli HMAC-SHA1 -> $3.00 -> %60 ($1.80) kasa + 14g Hold
    const blQuery = 'uid=u_demo&tx=bl1&raw=3.00&offer_name=Anket1';
    const blHash = signBitlabsQuery(blQuery, 'bl_secret_test');
    const blOk = await (await fetch(`${base}/api/postback/bitlabs?${blQuery}&hash=${blHash}`)).json();
    assert.equal(blOk.ok, true);
    assert.equal(blOk.holdDays, 14);
    assert.equal(Number((store.treasury.houseNetProfitUsd - startHouse).toFixed(4)), 1.8);

    // BitLabs chargeback -> Hold'dan geri alir
    const blCbQuery = 'uid=u_demo&tx=bl1&raw=3.00&type=RECONCILIATION';
    const blCbHash = signBitlabsQuery(blCbQuery, 'bl_secret_test');
    const blCb = await (await fetch(`${base}/api/postback/bitlabs?${blCbQuery}&hash=${blCbHash}`)).json();
    assert.equal(blCb.ok, true);
    assert.equal(blCb.action, 'CHARGEBACK_APPLIED');
    assert.equal(blCb.fromHold, true);

    // CPX Research gecersiz / gecerli MD5
    assert.equal((await fetch(`${base}/api/postback/cpx?user_id=u_demo&trans_id=cpx1&amount_usd=6.00&status=1&hash=bad`)).status, 401);
    const cpxHash = signCpxHash('cpx1', 'cpx_secret_test');
    const cpxOk = await (await fetch(`${base}/api/postback/cpx?user_id=u_demo&trans_id=cpx1&amount_usd=6.00&status=1&hash=${cpxHash}`)).json();
    assert.equal(cpxOk.ok, true);
    assert.equal(cpxOk.holdDays, 30);

    // Torox gecersiz / gecerli MD5
    assert.equal((await fetch(`${base}/api/postback/torox?user_id=u_demo&oid=tx1&payout=1.00&sig=bad`)).status, 401);
    const txSig = signToroxSig('tx1', 'u_demo', 'tx_secret_test');
    const txOk = await (await fetch(`${base}/api/postback/torox?user_id=u_demo&oid=tx1&payout=1.00&sig=${txSig}`)).json();
    assert.equal(txOk.ok, true);
    assert.equal(txOk.holdDays, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Telifsiz canli spor fikstur adaptoru ve public config guvenligi', async () => {
  clearSportsFeedCache();
  let shouldFail = false;
  const fakeSportsFetch = async () => {
    if (shouldFail) throw new Error('network down');
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          response: [
            {
              fixture: { id: 9001, date: new Date(Date.now() + 45 * 60000).toISOString() },
              league: { name: 'Avrupa Ligi', logo: 'https://forbidden.example/league.png', flag: 'https://forbidden.example/tr.png' },
              teams: {
                home: { name: 'Mavi Yildiz', logo: 'https://forbidden.example/home.png' },
                away: { name: 'Kuzey Spor', logo: 'https://forbidden.example/away.png' }
              }
            }
          ]
        };
      }
    };
  };

  const server = createAddonServer({
    store: createSystemStore(),
    adminApiKey: 'super_secret_admin',
    jwtSecret: 'super_secret_jwt',
    bitlabsSecret: 'super_secret_bitlabs',
    turnstileSiteKey: '0x4AAAAAA_PUBLIC_KEY',
    turnstileSecret: '0x4AAAAAA_PRIVATE_SECRET',
    sportsApiKey: 'demo_sports_key',
    sportsFetch: fakeSportsFetch
  });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Public config gizli anahtar sizdirmaz
    const pub = await (await fetch(`${base}/api/config/public`)).json();
    assert.equal(pub.ok, true);
    assert.equal(pub.turnstileSiteKey, '0x4AAAAAA_PUBLIC_KEY');
    assert.equal(pub.zeroThirdPartyLogos, true);
    const pubStr = JSON.stringify(pub);
    assert.equal(pubStr.includes('super_secret'), false);
    assert.equal(pubStr.includes('PRIVATE_SECRET'), false);

    // 2. Canli fikstur logo/flag/image alanlarini temizler
    const bull = await (await fetch(`${base}/api/bulletin?category=Futbol`)).json();
    assert.equal(bull.ok, true);
    assert.equal(bull.feedSource, 'live_api');
    assert.equal(bull.zeroThirdPartyLogos, true);
    assert.equal(bull.matches[0].id, 'live_9001');
    assert.equal(JSON.stringify(bull).includes('forbidden.example'), false);

    // 3. Canli fikstur favori kabul eder
    const fav = await (await fetch(`${base}/api/bulletin/favorite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', matchId: 'live_9001' })
    })).json();
    assert.equal(fav.ok, true);

    // 4. Ag hatasinda seed_fallback doner (cokmez)
    clearSportsFeedCache();
    shouldFail = true;
    const fb = await (await fetch(`${base}/api/bulletin`)).json();
    assert.equal(fb.ok, true);
    assert.equal(fb.feedSource, 'seed_fallback');
    assert.ok(fb.matches.length >= 10);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
