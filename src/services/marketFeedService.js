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
