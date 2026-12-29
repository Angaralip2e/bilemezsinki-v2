import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';

test('Kupon oynama, Hızlı Video ve Sunucu Yeniden Başlatma (Disk Kalıcılığı) %100 doğrulukla çalışır', async () => {
  const tmpFile = path.join(os.tmpdir(), `bs_snapshot_${Date.now()}.json`);

  // 1. Ilk sunucu oturumu
  const server1 = createAddonServer({ store: createSystemStore(), snapshotFile: tmpFile });
  await new Promise(resolve => server1.listen(0, '127.0.0.1', resolve));
  const base1 = `http://127.0.0.1:${server1.address().port}`;

  let savedHouseProfit = 0;
  try {
    const vid = await fetch(`${base1}/api/growth/watch-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo' })
    }).then(r => r.json());
    assert.equal(vid.ok, true);
    assert.equal(vid.gainedCh, 15);

    const cpn = await fetch(`${base1}/api/coupons/play`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'u_demo', totalOdds: 3.5, selectionCount: 3, forceWin: true })
    }).then(r => r.json());
    assert.equal(cpn.ok, true);
    assert.equal(cpn.effectiveStatus, 'WON');
    assert.ok(cpn.gainedPower > 300);

    const st1 = await fetch(`${base1}/api/state?userId=u_demo`).then(r => r.json());
    savedHouseProfit = st1.treasury.houseNetProfitUsd;
    assert.ok(savedHouseProfit > 0);
  } finally {
    await new Promise(resolve => server1.close(resolve));
  }

  // 2. Ikinci sunucu oturumu (ayni snapshot dosyasindan geri yukleme)
  const server2 = createAddonServer({ store: createSystemStore(), snapshotFile: tmpFile });
  await new Promise(resolve => server2.listen(0, '127.0.0.1', resolve));
  const base2 = `http://127.0.0.1:${server2.address().port}`;

  try {
    const st2 = await fetch(`${base2}/api/state?userId=u_demo`).then(r => r.json());
    assert.equal(st2.treasury.houseNetProfitUsd, savedHouseProfit);
    assert.ok(st2.currentUser.basePower > 1200);
  } finally {
    await new Promise(resolve => server2.close(resolve));
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});
