const BINANCE_PAIRS = {
  BTC: 'BTCUSDT',
  ETH: 'ETHUSDT',
  SOL: 'SOLUSDT',
  TON: 'TONUSDT'
};

const FALLBACK_PRICES = {
  BTC: 92500,
  ETH: 3420,
  SOL: 218.5,
  TON: 6.48
};

const VALID_INTERVALS = new Set(['1m', '5m', '15m', '1h']);

function computeEmaSeries(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function roundPrice(value, refPrice) {
  const digits = refPrice >= 1000 ? 2 : refPrice >= 10 ? 3 : 4;
  return Number(Number(value).toFixed(digits));
}

/**
 * Gercek OHLCV mum verisinden teknik gostergeler hesaplar:
 * EMA 7 / EMA 20, RSI (14), Destek / Direnc, Degisim %, Toplam Hacim ve Teknik Ozet Sinyali.
 */
export function computeTechnicalIndicators(candles = []) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      ema7: 0,
      ema20: 0,
      ema7Series: [],
      ema20Series: [],
      emaTrend: 'Nötr',
      rsi14: 50,
      rsiLabel: 'Nötr',
      support: 0,
      resistance: 0,
      changePct: 0,
      totalVolume: 0,
      signalScore: 50,
      signal: 'NÖTR'
    };
  }

  const closes = candles.map(c => Number(c.c));
  const refPrice = closes[closes.length - 1] || 1;
  const ema7Series = computeEmaSeries(closes, 7);
  const ema20Series = computeEmaSeries(closes, 20);
  const ema7 = roundPrice(ema7Series[ema7Series.length - 1], refPrice);
  const ema20 = roundPrice(ema20Series[ema20Series.length - 1], refPrice);
  const emaTrend = ema7 >= ema20 ? 'Yükseliş' : 'Düşüş';

  // Standart 14 periyotluk RSI
  let avgGain = 0;
  let avgLoss = 0;
  const diffs = [];
  for (let i = 1; i < closes.length; i++) {
    diffs.push(closes[i] - closes[i - 1]);
  }
  const rsiPeriod = Math.min(14, diffs.length);
  let rsi14 = 50;
  if (rsiPeriod > 0) {
    for (let i = 0; i < rsiPeriod; i++) {
      if (diffs[i] >= 0) avgGain += diffs[i];
      else avgLoss += Math.abs(diffs[i]);
    }
    avgGain /= rsiPeriod;
    avgLoss /= rsiPeriod;
    for (let i = rsiPeriod; i < diffs.length; i++) {
      const gain = diffs[i] > 0 ? diffs[i] : 0;
      const loss = diffs[i] < 0 ? Math.abs(diffs[i]) : 0;
      avgGain = (avgGain * (rsiPeriod - 1) + gain) / rsiPeriod;
      avgLoss = (avgLoss * (rsiPeriod - 1) + loss) / rsiPeriod;
    }
    if (avgLoss === 0 && avgGain === 0) rsi14 = 50;
    else if (avgLoss === 0) rsi14 = 100;
    else {
      const rs = avgGain / avgLoss;
      rsi14 = 100 - 100 / (1 + rs);
    }
  }
  rsi14 = Number(Math.max(0, Math.min(100, rsi14)).toFixed(1));
  const rsiLabel = rsi14 < 30 ? 'Aşırı Satım' : rsi14 > 70 ? 'Aşırı Alım' : 'Nötr';

  const support = roundPrice(Math.min(...candles.map(c => Number(c.l))), refPrice);
  const resistance = roundPrice(Math.max(...candles.map(c => Number(c.h))), refPrice);
  const firstOpen = Number(candles[0].o) || refPrice;
  const changePct = Number((((refPrice - firstOpen) / firstOpen) * 100).toFixed(2));
  const totalVolume = Number(candles.reduce((s, c) => s + (Number(c.v) || 0), 0).toFixed(2));

  // Kompozit teknik skor (0..100)
  let score = 50;
  score += ema7 >= ema20 ? 18 : -18;
  if (rsi14 < 30) score += 16;
  else if (rsi14 > 70) score -= 16;
  else score += (rsi14 - 50) * 0.25;
  const span = resistance - support;
  if (span > 0) {
    const pos = (refPrice - support) / span; // 0..1
    score += (pos - 0.5) * 20;
  }
  const signalScore = Math.round(Math.max(0, Math.min(100, score)));
  const signal = signalScore >= 60 ? 'AL' : signalScore <= 40 ? 'SAT' : 'NÖTR';

  return {
    ema7,
    ema20,
    ema7Series: ema7Series.map(v => roundPrice(v, refPrice)),
    ema20Series: ema20Series.map(v => roundPrice(v, refPrice)),
    emaTrend,
    rsi14,
    rsiLabel,
    support,
    resistance,
    changePct,
    totalVolume,
    signalScore,
    signal
  };
}

function buildFallbackCandles(symbol, interval, limit) {
  const basePrice = FALLBACK_PRICES[symbol] || FALLBACK_PRICES.BTC;
  const stepMsMap = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000 };
  const stepMs = stepMsMap[interval] || 900_000;
  const now = Date.now();
  const seedOffset = symbol.charCodeAt(0) + symbol.charCodeAt(1);
  const candles = [];
  let prev = basePrice * 0.992;

  for (let i = limit - 1; i >= 0; i--) {
    const idx = limit - 1 - i;
    const wave = Math.sin((idx + seedOffset) * 0.55) * 0.0028 + Math.cos((idx + seedOffset) * 0.23) * 0.0018;
    const drift = 0.00035;
    const o = prev;
    const c = o * (1 + wave + drift);
    const wickScale = Math.abs(c - o) * 0.55 + basePrice * 0.0012;
    const h = Math.max(o, c) + wickScale * (0.65 + (Math.sin(idx * 1.7 + seedOffset) + 1) * 0.25);
    const l = Math.min(o, c) - wickScale * (0.65 + (Math.cos(idx * 1.3 + seedOffset) + 1) * 0.25);
    const v = Number((120 + (Math.abs(Math.sin(idx + seedOffset)) * 420)).toFixed(2));
    candles.push({
      t: now - i * stepMs,
      o: roundPrice(o, basePrice),
      h: roundPrice(h, basePrice),
      l: roundPrice(l, basePrice),
      c: roundPrice(c, basePrice),
      v
    });
    prev = c;
  }
  return candles;
}

/**
 * Canli Binance Public API fiyat cekici (ag kapali/timeout durumunda guvenli fallback)
 */
export async function fetchLiveCryptoPrices({ fetchImpl = globalThis.fetch, timeoutMs = 2500 } = {}) {
  const symbolsParam = encodeURIComponent(JSON.stringify(Object.values(BINANCE_PAIRS)));
  const url = `https://api.binance.com/api/v3/ticker/price?symbols=${symbolsParam}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetchImpl(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const prices = { ...FALLBACK_PRICES };

    for (const [asset, pair] of Object.entries(BINANCE_PAIRS)) {
      const found = Array.isArray(data) ? data.find(x => x.symbol === pair) : null;
      if (found && Number.isFinite(Number(found.price))) {
        prices[asset] = Number(found.price);
      }
    }
    return { source: 'binance_live', fetchedAt: new Date().toISOString(), prices };
  } catch {
    return { source: 'fallback_reference', fetchedAt: new Date().toISOString(), prices: { ...FALLBACK_PRICES } };
  }
}

/**
 * Canli Binance Public API mum (kline) verisi ve teknik analiz indikatorleri
 */
export async function fetchCryptoKlines({
  symbol = 'BTC',
  interval = '15m',
  limit = 24,
  fetchImpl = globalThis.fetch,
  timeoutMs = 2500
} = {}) {
  const upperSym = String(symbol || 'BTC').toUpperCase();
  const safeSymbol = BINANCE_PAIRS[upperSym] ? upperSym : 'BTC';
  const pair = BINANCE_PAIRS[safeSymbol];
  const safeInterval = VALID_INTERVALS.has(interval) ? interval : '15m';
  const numLimit = Number(limit);
  const safeLimit = Number.isFinite(numLimit) ? Math.max(12, Math.min(60, Math.round(numLimit))) : 24;

  const url = `https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${safeInterval}&limit=${safeLimit}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetchImpl(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length < 2) throw new Error('Invalid kline payload');

    const candles = rows.map(row => ({
      t: Number(row[0]),
      o: Number(row[1]),
      h: Number(row[2]),
      l: Number(row[3]),
      c: Number(row[4]),
      v: Number(row[5])
    }));
    const currentPrice = candles[candles.length - 1].c;
    return {
      ok: true,
      symbol: safeSymbol,
      pair,
      interval: safeInterval,
      source: 'binance_live',
      fetchedAt: new Date().toISOString(),
      currentPrice,
      candles,
      indicators: computeTechnicalIndicators(candles)
    };
  } catch {
    const candles = buildFallbackCandles(safeSymbol, safeInterval, safeLimit);
    const currentPrice = candles[candles.length - 1].c;
    return {
      ok: true,
      symbol: safeSymbol,
      pair,
      interval: safeInterval,
      source: 'fallback_reference',
      fetchedAt: new Date().toISOString(),
      currentPrice,
      candles,
      indicators: computeTechnicalIndicators(candles)
    };
  }
}
