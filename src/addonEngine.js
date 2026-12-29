import crypto from 'node:crypto';

export const MIN_WITHDRAWAL_USD = 1.0;
export const BLOCKS_PER_DAY = 144;

/**
 * bilemezsinki.com -> Eklenti webhook HMAC-SHA256 imza dogrulamasi.
 */
export function signWebhookPayload(payloadString, secret) {
  return crypto.createHmac('sha256', secret).update(payloadString).digest('hex');
}

export function verifyWebhookSignature(payloadString, signatureHex, secret) {
  if (!signatureHex || !secret) return false;
  const expected = signWebhookPayload(payloadString, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signatureHex), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * bilemezsinki.com'dan gelen sonuclanmis kuponu kuresel guc puanina cevirir.
 * Kullanici gercek para yatirmaz; yalnizca ucretsiz kupon isabeti ve aktivite odullendirilir.
 */
export function scoreSettledCoupon({
  status,
  totalOdds = 1,
  selectionCount = 1,
  isProPredictor = false,
  dailyStreakDays = 0
}) {
  const safeOdds = Math.min(15, Math.max(1, Number(totalOdds) || 1));
  const safeSelections = Math.min(10, Math.max(1, Number(selectionCount) || 1));
  const streakBonusPct = Math.min(20, Math.max(0, Number(dailyStreakDays) || 0) * 2);
  const proBonusPct = isProPredictor ? 20 : 0;

  if (status !== 'WON') {
    // Kaybeden kupona ceza yok; sadece kucuk katilim puani
    return {
      won: false,
      baseGain: 15,
      multiplierPct: 0,
      gainedPower: 15
    };
  }

  const comboFactor = 1 + (safeSelections - 1) * 0.08;
  const baseGain = Math.round(100 * safeOdds * comboFactor);
  const multiplierPct = streakBonusPct + proBonusPct;
  const gainedPower = Math.round(baseGain * (1 + multiplierPct / 100));

  return {
    won: true,
    baseGain,
    multiplierPct,
    gainedPower
  };
}

/**
 * Ligsiz tek kuresel siralama ve blok odulu dagitimi.
 */
export function buildSingleGlobalRanking(players = [], blockPoolUsd = 10) {
  const sorted = [...players].sort((a, b) => {
    if (b.effectivePower !== a.effectivePower) return b.effectivePower - a.effectivePower;
    return a.isCurrentUser ? -1 : 1;
  });

  const totalNetworkPower = sorted.reduce((sum, p) => sum + Math.max(0, p.effectivePower || 0), 0);

  const ranked = sorted.map((p, idx) => {
    const power = Math.max(0, p.effectivePower || 0);
    const shareRatio = totalNetworkPower > 0 ? power / totalNetworkPower : 0;
    return {
      ...p,
      rank: idx + 1,
      sharePct: shareRatio * 100,
      blockRewardUsd: blockPoolUsd * shareRatio
    };
  });

  return {
    totalNetworkPower,
    blockPoolUsd,
    ranked
  };
}

/**
 * L2 dusuk esikli USDT cekim dogrulamasi.
 */
export function validateL2Withdrawal({ balanceUsd, requestedUsd, walletAddress, network = 'Base L2' }) {
  const amt = Number(requestedUsd);
  if (!walletAddress || String(walletAddress).trim().length < 10) {
    return { ok: false, reason: 'Geçerli bir L2 cüzdan adresi girilmelidir.' };
  }
  if (!Number.isFinite(amt) || amt < MIN_WITHDRAWAL_USD) {
    return { ok: false, reason: `Minimum çekim tutarı $${MIN_WITHDRAWAL_USD.toFixed(2)} USDT.` };
  }
  if (amt > balanceUsd) {
    return { ok: false, reason: 'Yetersiz USDT bakiyesi.' };
  }
  return {
    ok: true,
    network,
    amountUsd: Number(amt.toFixed(4)),
    remainingUsd: Number((balanceUsd - amt).toFixed(4))
  };
}
