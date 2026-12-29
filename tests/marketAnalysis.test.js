import test from 'node:test';
import assert from 'node:assert/strict';

import { createSystemStore } from '../src/db/store.js';
import { createAddonServer } from '../src/server.js';
import { computeTechnicalIndicators, fetchCryptoKlines } from '../src/services/marketFeedService.js';

test('Adım 6 — Teknik göstergeler (RSI, EMA 7/20, Destek/Direnç, Sinyal) yükselen ve düşen seride doğru çalışır', () => {
  const rising = Array.from({ length: 24 }, (_, i) => {
    const o = 100 + i * 1.5;
    const c = o + 1.2;
    return { t: 1000 + i * 60000, o, h: c + 0.5, l: o - 0.5, c, v: 200 + i * 5 };
  });
  const indUp = computeTechnicalIndicators(rising);
  assert.ok(indUp.rsi14 > 70, `Yükselen seride RSI > 70 olmalı (${indUp.rsi14})`);
  assert.equal(indUp.emaTrend, 'Yükseliş');
  assert.ok(indUp.ema7 > indUp.ema20);
  assert.ok(indUp.support <= indUp.resistance);
  assert.ok(indUp.changePct > 0);
  assert.equal(indUp.rsiLabel, 'Aşırı Alım');

  const falling = Array.from({ length: 24 }, (_, i) => {
    const o = 150 - i * 1.5;
    const c = o - 1.2;
    return { t: 1000 + i * 60000, o, h: o + 0.5, l: c - 0.5, c, v: 200 };
  });
  const indDown = computeTechnicalIndicators(falling);
  assert.ok(indDown.rsi14 < 30, `Düşen seride RSI < 30 olmalı (${indDown.rsi14})`);
  assert.equal(indDown.emaTrend, 'Düşüş');
  assert.ok(indDown.ema7 < indDown.ema20);
  assert.ok(indDown.changePct < 0);
  assert.equal(indDown.rsiLabel, 'Aşırı Satım');
});

test('Adım 6 — fetchCryptoKlines Binance yanıtını ve çevrimdışı fallback verisini doğru işler', async () => {
  const mockRows = Array.from({ length: 16 }, (_, i) => [
    1700000000000 + i * 900000,
    String(3400 + i * 3),
    String(3405 + i * 3),
    String(3395 + i * 3),
    String(3402 + i * 3),
    '125.5'
  ]);
  const live = await fetchCryptoKlines({
    symbol: 'eth',
    interval: '5m',
    limit: 16,
    fetchImpl: async () => ({ ok: true, json: async () => mockRows })
  });
  assert.equal(live.ok, true);
  assert.equal(live.symbol, 'ETH');
  assert.equal(live.interval, '5m');
  assert.equal(live.source, 'binance_live');
  assert.equal(live.candles.length, 16);
  assert.ok(live.indicators.ema7 > 0);

  const fallback = await fetchCryptoKlines({
    symbol: 'SOL',
    interval: '15m',
    limit: 20,
    fetchImpl: async () => { throw new Error('offline'); }
  });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.symbol, 'SOL');
  assert.equal(fallback.source, 'fallback_reference');
  assert.equal(fallback.candles.length, 20);
  assert.ok(fallback.indicators.support <= fallback.indicators.resistance);
});

test('Adım 6 — GET /api/market/klines HTTP ucu 20 mum ve eksiksiz teknik analiz döner', async () => {
  const store = createSystemStore();
  const server = createAddonServer({ store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${base}/api/market/klines?symbol=ETH&interval=5m&limit=20`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.symbol, 'ETH');
    assert.equal(data.interval, '5m');
    assert.equal(data.candles.length, 20);
    assert.ok(typeof data.indicators.rsi14 === 'number');
    assert.ok(['AL', 'SAT', 'NÖTR'].includes(data.indicators.signal));
    assert.ok(data.indicators.support <= data.indicators.resistance);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
