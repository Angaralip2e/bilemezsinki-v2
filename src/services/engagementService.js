import { addPowerLedger, ensureUser } from '../db/store.js';
import { scoreSettledCoupon } from '../addonEngine.js';
import { settleCryptoPrediction } from '../predictionBot.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';

/**
 * 7/24 Kripto Tahmin + 2x Turbo (Odullu Video veya CH Puan Yakimi)
 * Birbirine bagli akis: 2x Turbo reklam izletirse kasaya aninda nakit gelir -> blok havuzu buyur.
 */
export function playAndSettleCryptoRound(store, {
  eventId,
  userId,
  symbol = 'BTC',
  pick = 'UP',
  startPrice = 92500,
  closePrice = 92800,
  use2xTurbo = false,
  turboSource = 'rewarded_video', // 'rewarded_video' | 'burn_ch'
  fast = false // 5 dk Hizli Tur: odul yarim
}) {
  if (eventId && store.processedEvents.has(eventId)) {
    return { duplicate: true, eventId };
  }
  const user = ensureUser(store, userId);

  let turboApplied = false;
  let revenueTriggered = null;

  if (use2xTurbo) {
    if (turboSource === 'burn_ch') {
      if (user.chPoints < 100) {
        return { ok: false, reason: '2x Turbo için en az 100 CH puanı gerekir.' };
      }
      user.chPoints -= 100;
      turboApplied = true;
    } else {
      // Odullu video reklam geliri kasaya yazilir ($0.015 muhafazakar eCPM video)
      revenueTriggered = recordExternalRevenue(store, {
        eventId: `${eventId || Date.now()}_turbo_ad`,
        channel: 'rewarded_video',
        grossUsd: 0.015,
        userId,
        note: `2x_turbo_${symbol}`
      });
      turboApplied = true;
    }
  }

  const outcome = settleCryptoPrediction({ startPrice, closePrice, pick });
  if (eventId) store.processedEvents.add(eventId);

  const basePower = outcome.won && turboApplied ? outcome.gainedPower * 2 : outcome.gainedPower;
  const gainedPower = fast ? Math.round(basePower * 0.5) : basePower;
  if (gainedPower > 0) {
    addPowerLedger(store, {
      userId,
      delta: gainedPower,
      reason: `crypto_round_${symbol}_${outcome.won ? 'WON' : 'PARTICIPATION'}`,
      refId: eventId || symbol
    });
  }

  if (outcome.won) {
    user.overclockPct = Math.min(50, (user.overclockPct || 0) + outcome.gainedOverclockPct);
    user.chPoints += fast ? 1 : 3;
  }

  return {
    ok: true,
    symbol,
    outcome,
    turboApplied,
    gainedPower,
    newOverclockPct: user.overclockPct,
    revenueTriggered
  };
}

/**
 * bilemezsinki.com Kupon Sonuclandi Webhook + Kupon Kalkani
 */
export function processCouponSettledEvent(store, {
  eventId,
  userId,
  username,
  status,
  totalOdds,
  selectionCount,
  isProPredictor = false,
  dailyStreakDays = 1,
  shieldedByVideo = false
}) {
  if (!eventId) throw new Error('eventId zorunludur.');
  if (store.processedEvents.has(eventId)) {
    return { duplicate: true, eventId };
  }

  const user = ensureUser(store, userId, username);
  user.isPro = Boolean(isProPredictor);
  user.streakDays = Math.max(user.streakDays, Number(dailyStreakDays) || 1);

  let revenueTriggered = null;
  let effectiveStatus = status;

  // Kupon 1 mactan yattiysa ve oyuncu Kupon Kalkani (odullu video) kullandiysa kismi koruma
  if (status === 'LOST' && shieldedByVideo) {
    revenueTriggered = recordExternalRevenue(store, {
      eventId: `${eventId}_shield_ad`,
      channel: 'rewarded_video',
      grossUsd: 0.015,
      userId,
      note: 'coupon_shield'
    });
    effectiveStatus = 'SHIELDED';
  }

  store.processedEvents.add(eventId);

  let gainedPower = 15;
  if (effectiveStatus === 'WON') {
    const scored = scoreSettledCoupon({
      status: 'WON',
      totalOdds,
      selectionCount,
      isProPredictor: user.isPro,
      dailyStreakDays: user.streakDays
    });
    gainedPower = scored.gainedPower;
    user.chPoints += Math.min(15, Math.max(2, Math.round((Number(totalOdds) || 1) * 3)));
  } else if (effectiveStatus === 'SHIELDED') {
    gainedPower = 85; // Kalkan sayesinde kayip yerine guclu koruma puani
  }

  addPowerLedger(store, {
    userId,
    delta: gainedPower,
    reason: `coupon_${effectiveStatus}`,
    refId: eventId
  });

  return {
    duplicate: false,
    effectiveStatus,
    gainedPower,
    revenueTriggered
  };
}

/**
 * Kopya Kupon (Copy-Predict):
 * Oyuncu PRO Tahmincinin kuponunu kopyalar -> Odullu Video kasaya gelir yazar ->
 * Hem kopyalayan hem PRO Tahminci kuresel guc kazanir.
 */
export function copyProCoupon(store, { eventId, userId, copyCouponId, useProPass = false }) {
  if (eventId && store.processedEvents.has(eventId)) {
    return { duplicate: true, eventId };
  }

  const coupon = store.copyCoupons.find(c => c.id === copyCouponId);
  if (!coupon) return { ok: false, reason: 'Kopyalanacak kupon bulunamadı.' };

  const user = ensureUser(store, userId);
  let revenueTriggered = null;

  if (!useProPass) {
    revenueTriggered = recordExternalRevenue(store, {
      eventId: `${eventId || Date.now()}_copy_ad`,
      channel: 'rewarded_video',
      grossUsd: 0.015,
      userId,
      note: `copy_coupon_${copyCouponId}`
    });
  }

  if (eventId) store.processedEvents.add(eventId);
  coupon.copies += 1;

  // Kopyalayan oyuncu +25 GP, PRO Tahminci +35 GP komisyon alir
  addPowerLedger(store, { userId, delta: 25, reason: `copy_coupon:${copyCouponId}`, refId: eventId });
  if (coupon.authorId !== userId) {
    addPowerLedger(store, { userId: coupon.authorId, delta: 35, reason: `copy_royalty:${copyCouponId}`, refId: eventId });
  }

  return {
    ok: true,
    coupon,
    copierGain: 25,
    authorRoyaltyGain: coupon.authorId !== userId ? 35 : 0,
    revenueTriggered
  };
}
