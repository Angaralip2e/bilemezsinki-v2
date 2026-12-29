import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('Adım 3 — Admin Kasa şifre kilidi: normal kullanıcı kasa kârını ve APML/leads verisini göremez, doğru anahtar görür', async () => {
  const adminKey = 'super_gizli_kasa_anahtari';
  const server = createAddonServer({ store: createSystemStore(), adminApiKey: adminKey });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Anahtarsiz APML ve Sponsor Leads erisimi 401 ile engellenir
    const noAuthApml = await fetch(`${base}/api/admin/apml-report`);
    assert.equal(noAuthApml.status, 401);

    const noAuthLeads = await fetch(`${base}/api/sponsors/leads`);
    assert.equal(noAuthLeads.status, 401);

    // 2. Normal kullanici /api/state icinde net kasa karini goremez
    const userState = await fetch(`${base}/api/state?userId=u_demo`).then(r => r.json());
    assert.equal(userState.treasury.houseNetProfitUsd, undefined);
    assert.ok(typeof userState.treasury.pendingPoolUsd === 'number');

    // 3. Dogru X-Admin-Key ile tum APML, Sponsor Leads ve net kasa kari acilir
    const okApml = await fetch(`${base}/api/admin/apml-report`, {
      headers: { 'X-Admin-Key': adminKey }
    });
    assert.equal(okApml.status, 200);

    const adminState = await fetch(`${base}/api/state?userId=u_demo`, {
      headers: { 'X-Admin-Key': adminKey }
    }).then(r => r.json());
    assert.ok(adminState.treasury.houseNetProfitUsd > 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
