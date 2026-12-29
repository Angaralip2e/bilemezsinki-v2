import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateTargetBreachRound } from '../src/predictionBot.js';
import { evaluateProPredictorEligibility } from '../src/addonEngine.js';
import { createSystemStore } from '../src/db/store.js';
import { getClanWarStandings } from '../src/services/growthService.js';

test('Finans hedef aşımı: eşitlik aşım sayılmaz (>), aşım sonrası tahmin 1.00 VOID olur', () => {
  const start = 1000;
  const end = 2000;

  // Esitlik (high === target) -> asim sayilmaz (NO kazanir)
  const eq = evaluateTargetBreachRound({
    targetPrice: 80000,
    highPrice: 80000,
    pick: 'NO',
    submittedAtMs: 1200,
    intervalStartMs: start,
    intervalEndMs: end
  });
  assert.equal(eq.status, 'SETTLED');
  assert.equal(eq.actual, 'NO');
  assert.equal(eq.won, true);

  // Asim gerceklestikten sonra yapilan tahmin -> 1.00 VOID
  const late = evaluateTargetBreachRound({
    targetPrice: 80000,
    highPrice: 80500,
    pick: 'YES',
    submittedAtMs: 1600,
    breachDetectedAtMs: 1500,
    intervalStartMs: start,
    intervalEndMs: end
  });
  assert.equal(late.status, 'VOID');
  assert.equal(late.multiplier, 1.0);
});

test('Takım Ligi adalet formülü: Toplam Katkı / Sezon Başı Kadro Sayısı ile sıralar', () => {
  const store = createSystemStore();
  const standings = getClanWarStandings(store);
  assert.equal(standings.length, 3);
  assert.ok(standings[0].fairTeamScore >= standings[1].fairTeamScore);
  assert.equal(standings[0].cycleRule, 'Pazartesi 00:00 (UTC+3)');
});

test('PRO Tahminci: 20 geçerli kupon, >=%65 isabet, 7 farklı gün; tekrar ve VOID hariç', () => {
  const now = Date.now();
  const coupons = [];
  for (let i = 0; i < 20; i++) {
    const dayOffset = (i % 8) + 1;
    coupons.push({
      id: `c_${i}`,
      status: i < 14 ? 'WON' : 'LOST', // %70 isabet
      selectionKeys: [`match_${i}_MS1`],
      settledAt: new Date(now - dayOffset * 24 * 3600 * 1000).toISOString()
    });
  }
  // Tekrar eden ayni secim ve VOID kuponu ekle (sayilmamali)
  coupons.push({ id: 'dup', status: 'WON', selectionKeys: ['match_0_MS1'], settledAt: new Date(now - 2 * 3600 * 1000).toISOString() });
  coupons.push({ id: 'voided', status: 'VOID', selectionKeys: ['match_99'], settledAt: new Date(now - 2 * 3600 * 1000).toISOString() });

  const res = evaluateProPredictorEligibility(coupons, now);
  assert.equal(res.eligible, true);
  assert.equal(res.validCount, 20);
  assert.equal(res.hitRatePct, 70);
  assert.ok(res.uniqueDays >= 7);
});
