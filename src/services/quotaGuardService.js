export const DAILY_LIMITS = {
  wheel: 5,   // Gunde en fazla 5 sans carki
  video: 15,  // Gunde en fazla 15 hizli video odulu
  streak: 1   // Gunde en fazla 1 giris serisi odulu
};

export const ACTION_COOLDOWN_MS = {
  wheel: 2 * 60 * 1000,  // 2 dakika (reklam agi ban korumasi)
  video: 2 * 60 * 1000,  // 2 dakika (reklam agi ban korumasi)
  streak: 0
};

export const CRYPTO_ROUND_MS = 15 * 60 * 1000; // 15 dakika

function getTurkeyDateKey(nowMs = Date.now()) {
  return new Date(nowMs + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function getCryptoWindowId(nowMs = Date.now()) {
  return Math.floor(nowMs / CRYPTO_ROUND_MS);
}

function ensureQuotaBucket(store, userId, nowMs = Date.now()) {
  if (!store.quotas) store.quotas = new Map();
  const dayKey = getTurkeyDateKey(nowMs);
  const existing = store.quotas.get(userId);
  if (!existing || existing.dayKey !== dayKey) {
    const fresh = {
      dayKey,
      wheel: 0,
      video: 0,
      streak: 0,
      lastActionAt: {},
      cryptoLocks: {}
    };
    store.quotas.set(userId, fresh);
    return fresh;
  }
  return existing;
}

/**
 * Gunluk kota + 2 dakika reklam ban korumasi bekleme kontrolu
 */
export function consumeDailyQuota(store, { userId, action, nowMs = Date.now(), skipCooldown = false }) {
  const limit = DAILY_LIMITS[action];
  if (!limit) return { ok: true };

  const bucket = ensureQuotaBucket(store, userId, nowMs);
  const labels = { wheel: 'Günlük Şans Çarkı', video: 'Hızlı Video', streak: 'Günlük Giriş Serisi' };

  if (bucket[action] >= limit) {
    return {
      ok: false,
      statusCode: 429,
      reason: `${labels[action]} günlük limitin (${limit}/${limit}) doldu. Yarın 00:00’da yenilenir.`,
      used: bucket[action],
      limit
    };
  }

  const cooldownMs = ACTION_COOLDOWN_MS[action] || 0;
  const lastAt = bucket.lastActionAt[action] || 0;
  if (!skipCooldown && cooldownMs > 0 && lastAt > 0 && (nowMs - lastAt) < cooldownMs) {
    const remainSec = Math.max(1, Math.ceil((cooldownMs - (nowMs - lastAt)) / 1000));
    return {
      ok: false,
      statusCode: 429,
      reason: `${labels[action]} için reklam koruması aktif. ${remainSec} sn sonra tekrar dene.`,
      retryAfterSec: remainSec
    };
  }

  bucket[action] += 1;
  bucket.lastActionAt[action] = nowMs;
  return { ok: true, used: bucket[action], limit, remaining: limit - bucket[action] };
}

/**
 * 15 dakikalik kripto turunda ayni coine yalnizca 1 tahmin kilidi
 */
export function lockCryptoRoundSlot(store, { userId, symbol, nowMs = Date.now() }) {
  const bucket = ensureQuotaBucket(store, userId, nowMs);
  const windowId = getCryptoWindowId(nowMs);
  const key = String(symbol || 'BTC').toUpperCase();

  if (bucket.cryptoLocks[key] === windowId) {
    const nextWindowMs = (windowId + 1) * CRYPTO_ROUND_MS;
    const remainSec = Math.max(1, Math.ceil((nextWindowMs - nowMs) / 1000));
    const min = Math.floor(remainSec / 60);
    const sec = remainSec % 60;
    return {
      ok: false,
      statusCode: 429,
      reason: `Bu 15 dakikalık ${key} turunda zaten tahmin yaptın. Yeni tur için ${min} dk ${sec} sn bekle.`,
      retryAfterSec: remainSec
    };
  }

  bucket.cryptoLocks[key] = windowId;
  return { ok: true, symbol: key, windowId };
}

export function getUserQuotaStatus(store, userId, nowMs = Date.now()) {
  const bucket = ensureQuotaBucket(store, userId, nowMs);
  return {
    dayKey: bucket.dayKey,
    wheel: { used: bucket.wheel, limit: DAILY_LIMITS.wheel, remaining: Math.max(0, DAILY_LIMITS.wheel - bucket.wheel) },
    video: { used: bucket.video, limit: DAILY_LIMITS.video, remaining: Math.max(0, DAILY_LIMITS.video - bucket.video) },
    streak: { used: bucket.streak, limit: DAILY_LIMITS.streak, remaining: Math.max(0, DAILY_LIMITS.streak - bucket.streak) }
  };
}
