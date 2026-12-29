/**
 * 7/24 Otomatik Kripto Tahmin Turu Ureticisi & Sonuclandiricisi
 * Sitede "0 aktif iddia" kalmasi sorununu kalici olarak cozer.
 */
export const SUPPORTED_ASSETS = [
  { symbol: 'BTC', name: 'Bitcoin', defaultPrice: 92400 },
  { symbol: 'ETH', name: 'Ethereum', defaultPrice: 3420 },
  { symbol: 'SOL', name: 'Solana', defaultPrice: 218 },
  { symbol: 'TON', name: 'Toncoin', defaultPrice: 6.45 }
];

export function generateCryptoRounds({
  prices = {},
  durationMinutes = 15,
  nowMs = Date.now()
} = {}) {
  const closesAt = new Date(nowMs + durationMinutes * 60 * 1000).toISOString();
  return SUPPORTED_ASSETS.map(asset => {
    const startPrice = Number(prices[asset.symbol] ?? asset.defaultPrice);
    return {
      roundId: `${asset.symbol.toLowerCase()}_${durationMinutes}m_${Math.floor(nowMs / 1000)}`,
      symbol: asset.symbol,
      title: `${asset.name} (${asset.symbol}) ${durationMinutes} dk içinde $${startPrice.toLocaleString('en-US')} üstünde kapanır mı?`,
      startPrice,
      durationMinutes,
      closesAt,
      status: 'OPEN',
      rewardPower: 140,
      overclockGainPct: 15
    };
  });
}

/**
 * Kapanis fiyatina gore tahmini sonuclandirir.
 * pick: 'UP' | 'DOWN'
 */
export function settleCryptoPrediction({ startPrice, closePrice, pick, rewardPower = 140, overclockGainPct = 15 }) {
  const start = Number(startPrice);
  const close = Number(closePrice);
  if (!Number.isFinite(start) || !Number.isFinite(close) || start <= 0) {
    return { status: 'INVALID', won: false, gainedPower: 0, gainedOverclockPct: 0 };
  }

  if (close === start) {
    return { status: 'VOID', won: false, gainedPower: 0, gainedOverclockPct: 0 };
  }

  const actual = close > start ? 'UP' : 'DOWN';
  const won = pick === actual;

  return {
    status: 'SETTLED',
    actual,
    won,
    gainedPower: won ? rewardPower : 15, // katilim tesvigi: kucuk aktivite puani
    gainedOverclockPct: won ? overclockGainPct : 0
  };
}

/**
 * bilemezsinki.com Finans Hedef Asimi & 1.00 Void Kurali:
 * - Izleme araligi [intervalStartMs, intervalEndMs) (baslangic dahil, bitis haric)
 * - Hedefe esitlik asim sayilmaz (kesin buyuktur: highPrice > targetPrice)
 * - Hedef asimi gerceklestikten sonra veya belirsiz aralikta yapilan secimler 1.00 oranla VOID olur.
 */
export function evaluateTargetBreachRound({
  targetPrice,
  highPrice,
  pick = 'YES', // 'YES' | 'NO'
  submittedAtMs,
  breachDetectedAtMs = null,
  intervalStartMs,
  intervalEndMs,
  rewardPower = 140
}) {
  if (submittedAtMs < intervalStartMs || submittedAtMs >= intervalEndMs) {
    return { status: 'VOID', multiplier: 1.0, won: false, gainedPower: 0, reason: 'OUT_OF_INTERVAL' };
  }

  const breached = Number(highPrice) > Number(targetPrice); // esitlik asim sayilmaz

  if (breached && breachDetectedAtMs !== null && submittedAtMs >= breachDetectedAtMs) {
    return { status: 'VOID', multiplier: 1.0, won: false, gainedPower: 0, reason: 'SUBMITTED_AFTER_BREACH' };
  }

  const actual = breached ? 'YES' : 'NO';
  const won = pick === actual;

  return {
    status: 'SETTLED',
    actual,
    won,
    multiplier: won ? 1.8 : 0,
    gainedPower: won ? rewardPower : 15
  };
}
