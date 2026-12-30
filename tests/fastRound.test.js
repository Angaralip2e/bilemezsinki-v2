import test from 'node:test';
import assert from 'node:assert/strict';
import { createSystemStore } from '../src/db/store.js';
import { lockCryptoRoundSlot, FAST_ROUND_DAILY_LIMIT, CRYPTO_FAST_ROUND_MS } from '../src/services/quotaGuardService.js';
import { playAndSettleCryptoRound } from '../src/services/engagementService.js';
import { BILEMEZSINKI_REWARD_CATALOG } from '../src/config/rewardCatalog.js';

test('5 dk Hizli Tur: yalnizca BTC, 5 dk kilidi, gunluk 12 limit ve yarim odul', () => {
  const store = createSystemStore();
  const t0 = Date.UTC(2026, 0, 5, 10, 0, 0);
  assert.equal(lockCryptoRoundSlot(store, { userId: 'u1', symbol: 'ETH', fast: true, nowMs: t0 }).ok, false);

  assert.equal(lockCryptoRoundSlot(store, { userId: 'u1', symbol: 'BTC', fast: true, nowMs: t0 }).ok, true);
  const again = lockCryptoRoundSlot(store, { userId: 'u1', symbol: 'BTC', fast: true, nowMs: t0 + 60_000 });
  assert.equal(again.ok, false);
  assert.equal(again.statusCode, 429);

  // 15 dk BTC kilidi ayri calisir
  assert.equal(lockCryptoRoundSlot(store, { userId: 'u1', symbol: 'BTC', nowMs: t0 }).ok, true);

  let ok = 1;
  for (let i = 1; i < 40; i++) {
    const r = lockCryptoRoundSlot(store, { userId: 'u1', symbol: 'BTC', fast: true, nowMs: t0 + i * CRYPTO_FAST_ROUND_MS });
    if (r.ok) ok++;
  }
  assert.equal(ok, FAST_ROUND_DAILY_LIMIT);

  const a = playAndSettleCryptoRound(createSystemStore(), { eventId: 'e1', userId: 'a', symbol: 'BTC', pick: 'UP', startPrice: 100, closePrice: 101 });
  const b = playAndSettleCryptoRound(createSystemStore(), { eventId: 'e2', userId: 'b', symbol: 'BTC', pick: 'UP', startPrice: 100, closePrice: 101, fast: true });
  assert.equal(b.gainedPower, Math.round(a.gainedPower * 0.5));
});

test('Ilk odul urunleri: 100 ve 150 CH, maliyet sifir', () => {
  for (const [id, ch] of [['cos_title_cirak', 100], ['cos_title_btc', 150]]) {
    const r = BILEMEZSINKI_REWARD_CATALOG.find(x => x.id === id);
    assert.ok(r);
    assert.equal(r.costCh, ch);
    assert.equal(r.supplierCostUsd, 0);
  }
});
