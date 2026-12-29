import test from 'node:test';
import assert from 'node:assert/strict';

import { generateCryptoRounds, settleCryptoPrediction } from '../src/predictionBot.js';
import {
  buildSingleGlobalRanking,
  scoreSettledCoupon,
  signWebhookPayload,
  validateL2Withdrawal,
  verifyWebhookSignature
} from '../src/addonEngine.js';

test('Otomatik kripto tahmin botu 4 ana varlık için açık tur üretir', () => {
  const rounds = generateCryptoRounds({ prices: { BTC: 95000 }, durationMinutes: 15, nowMs: 1700000000000 });
  assert.equal(rounds.length, 4);
  assert.equal(rounds[0].symbol, 'BTC');
  assert.equal(rounds[0].startPrice, 95000);
  assert.equal(rounds[0].status, 'OPEN');
});

test('Kripto tahmin sonuçlandırıcı doğru tahmine tam güç ve Overclock verir', () => {
  const win = settleCryptoPrediction({ startPrice: 95000, closePrice: 95420, pick: 'UP' });
  assert.equal(win.won, true);
  assert.equal(win.actual, 'UP');
  assert.equal(win.gainedPower, 140);
  assert.equal(win.gainedOverclockPct, 15);

  const lose = settleCryptoPrediction({ startPrice: 95000, closePrice: 94800, pick: 'UP' });
  assert.equal(lose.won, false);
  assert.equal(lose.gainedPower, 15);
  assert.equal(lose.gainedOverclockPct, 0);
});

test('HMAC-SHA256 webhook imza doğrulaması geçerli imzayı onaylar, sahtesini reddeder', () => {
  const payload = JSON.stringify({ eventId: 'evt_1', couponId: 'cpn_1', status: 'WON' });
  const secret = 'test_webhook_secret';
  const sig = signWebhookPayload(payload, secret);

  assert.equal(verifyWebhookSignature(payload, sig, secret), true);
  assert.equal(verifyWebhookSignature(payload, 'yanlis_imza', secret), false);
});

test('Kazanan kupon PRO Tahminci (+20%) ve 5 günlük seri (+10%) ile doğru güce dönüşür', () => {
  // baseGain = 100 * 3.0 * (1 + 2 * 0.08) = 348; multiplier = +30% -> 452
  const res = scoreSettledCoupon({
    status: 'WON',
    totalOdds: 3.0,
    selectionCount: 3,
    isProPredictor: true,
    dailyStreakDays: 5
  });
  assert.equal(res.won, true);
  assert.equal(res.baseGain, 348);
  assert.equal(res.multiplierPct, 30);
  assert.equal(res.gainedPower, 452);
});

test('Ligsiz tek küresel sıralama blok havuzunu ağ payına göre doğru dağıtır', () => {
  const result = buildSingleGlobalRanking([
    { id: 'u1', name: 'A', effectivePower: 3000 },
    { id: 'u2', name: 'Sen', effectivePower: 1000, isCurrentUser: true }
  ], 20);

  assert.equal(result.totalNetworkPower, 4000);
  assert.equal(result.ranked[0].rank, 1);
  assert.equal(result.ranked[1].rank, 2);
  assert.equal(result.ranked[1].sharePct, 25);
  assert.equal(result.ranked[1].blockRewardUsd, 5);
});

test('L2 çekim doğrulaması cüzdan adresi ve $1.00 eşiğini kontrol eder', () => {
  const noWallet = validateL2Withdrawal({ balanceUsd: 5, requestedUsd: 2, walletAddress: '' });
  assert.equal(noWallet.ok, false);

  const ok = validateL2Withdrawal({ balanceUsd: 5, requestedUsd: 2.5, walletAddress: '0x1234567890abcdef' });
  assert.equal(ok.ok, true);
  assert.equal(ok.remainingUsd, 2.5);
});
