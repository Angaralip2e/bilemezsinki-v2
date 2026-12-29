import crypto from 'node:crypto';
import { appendAuditLog } from './auditAndComplianceService.js';

function getTodayKeyTr(nowMs = Date.now()) {
  const trDate = new Date(nowMs + 3 * 60 * 60 * 1000);
  return trDate.toISOString().slice(0, 10);
}

function isLoopbackIp(ip) {
  const clean = String(ip || '').trim();
  return !clean || clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
}

export function ensureSecurityState(store) {
  if (!store.security || typeof store.security !== 'object') {
    store.security = {
      ipUsers: {},
      deviceUsers: {},
      blockedEvents: [],
      rateBuckets: new Map(),
      dailyInvites: {},
      usedAdNonces: new Set()
    };
  }
  if (!store.security.ipUsers || typeof store.security.ipUsers !== 'object') store.security.ipUsers = {};
  if (!store.security.deviceUsers || typeof store.security.deviceUsers !== 'object') store.security.deviceUsers = {};
  if (!Array.isArray(store.security.blockedEvents)) store.security.blockedEvents = [];
  if (!(store.security.rateBuckets instanceof Map)) store.security.rateBuckets = new Map();
  if (!store.security.dailyInvites || typeof store.security.dailyInvites !== 'object') store.security.dailyInvites = {};
  if (!(store.security.usedAdNonces instanceof Set)) {
    store.security.usedAdNonces = new Set(Array.isArray(store.security.usedAdNonces) ? store.security.usedAdNonces : []);
  }
  return store.security;
}

export function recordBlockedEvent(store, { eventType, userId = null, ipAddress = '', deviceFingerprint = '', reason = '' }) {
  const sec = ensureSecurityState(store);
  const evt = {
    id: `sec_${Date.now()}_${sec.blockedEvents.length + 1}`,
    ts: new Date().toISOString(),
    eventType,
    userId,
    ipAddress: String(ipAddress || '').slice(0, 64),
    deviceFingerprint: String(deviceFingerprint || '').slice(0, 64),
    reason: String(reason || '').slice(0, 200)
  };
  sec.blockedEvents.unshift(evt);
  if (sec.blockedEvents.length > 100) sec.blockedEvents = sec.blockedEvents.slice(0, 100);
  return evt;
}

export async function verifyTurnstileToken({
  token = '',
  ipAddress = '',
  secret = '',
  fetchImpl = globalThis.fetch
} = {}) {
  if (!secret) return { ok: true, skipped: true };
  if (!token || String(token).trim().length < 4) {
    return { ok: false, reason: 'İnsan doğrulaması (Cloudflare Turnstile) gereklidir.' };
  }
  try {
    const body = new URLSearchParams({
      secret: String(secret),
      response: String(token),
      ...(ipAddress ? { remoteip: String(ipAddress) } : {})
    });
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await res.json();
    if (data && data.success === true) {
      return { ok: true, skipped: false };
    }
    return { ok: false, reason: 'Bot koruması doğrulaması başarısız oldu.' };
  } catch {
    return { ok: false, reason: 'Turnstile doğrulama servisine ulaşılamadı.' };
  }
}

export function signRewardedAdProof({ userId, action, nonce, timestamp }, secret) {
  const canonical = `${String(userId)}:${String(action)}:${String(nonce)}:${String(timestamp)}`;
  const sig = crypto.createHmac('sha256', String(secret)).update(canonical).digest('hex');
  return `${nonce}.${timestamp}.${sig}`;
}

export function verifyRewardedAdProof(store, {
  proofToken = '',
  userId,
  action,
  secret = '',
  nowMs = Date.now()
}) {
  if (!secret) return { ok: true, skipped: true };
  const sec = ensureSecurityState(store);
  const parts = String(proofToken || '').trim().split('.');
  if (parts.length !== 3) {
    recordBlockedEvent(store, { eventType: 'AD_PROOF_INVALID', userId, reason: `${action}: eksik/bozuk SSV proof` });
    return { ok: false, reason: 'Geçerli ödüllü reklam SSV doğrulaması gereklidir.' };
  }
  const [nonce, tsStr, sigHex] = parts;
  const ts = Number(tsStr);
  const nowSec = Math.floor(nowMs / 1000);
  if (!nonce || !Number.isFinite(ts) || Math.abs(nowSec - ts) > 300) {
    recordBlockedEvent(store, { eventType: 'AD_PROOF_EXPIRED', userId, reason: `${action}: SSV proof süresi doldu` });
    return { ok: false, reason: 'Reklam doğrulama süresi dolmuş.' };
  }
  if (sec.usedAdNonces.has(nonce)) {
    recordBlockedEvent(store, { eventType: 'AD_PROOF_REPLAY', userId, reason: `${action}: tekrar kullanılan nonce (${nonce})` });
    return { ok: false, reason: 'Bu reklam doğrulaması daha önce kullanılmış (replay engellendi).' };
  }

  const expectedSig = crypto
    .createHmac('sha256', String(secret))
    .update(`${String(userId)}:${String(action)}:${String(nonce)}:${String(tsStr)}`)
    .digest('hex');
  const a = Buffer.from(sigHex, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    recordBlockedEvent(store, { eventType: 'AD_PROOF_FORGED', userId, reason: `${action}: sahte SSV imzası` });
    return { ok: false, reason: 'Reklam doğrulama imzası geçersiz.' };
  }

  sec.usedAdNonces.add(nonce);
  return { ok: true, skipped: false, nonce };
}

export function checkRateLimit(store, {
  key,
  limit = 120,
  windowMs = 60000,
  ipAddress = '',
  nowMs = Date.now()
}) {
  const sec = ensureSecurityState(store);
  const cutoff = nowMs - windowMs;
  const prev = sec.rateBuckets.get(key) || [];
  const active = prev.filter(ts => ts > cutoff);

  if (active.length >= limit) {
    const oldest = active[0] || nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    sec.rateBuckets.set(key, active);
    recordBlockedEvent(store, {
      eventType: 'RATE_LIMIT_EXCEEDED',
      ipAddress,
      reason: `${key} (${active.length}/${limit})`
    });
    return {
      ok: false,
      retryAfterSec,
      reason: `Çok fazla istek gönderildi. Lütfen ${retryAfterSec} sn bekleyin.`
    };
  }

  active.push(nowMs);
  sec.rateBuckets.set(key, active);
  return { ok: true, remaining: limit - active.length };
}

export function trackDeviceAndIp(store, { userId, deviceFingerprint = '', ipAddress = '' }) {
  const sec = ensureSecurityState(store);
  const fp = String(deviceFingerprint || '').trim();
  const ip = String(ipAddress || '').trim();

  if (fp && userId) {
    if (!Array.isArray(sec.deviceUsers[fp])) sec.deviceUsers[fp] = [];
    if (!sec.deviceUsers[fp].includes(userId)) {
      sec.deviceUsers[fp].push(userId);
      if (sec.deviceUsers[fp].length > 1) {
        recordBlockedEvent(store, {
          eventType: 'MULTI_ACCOUNT_DEVICE',
          userId,
          deviceFingerprint: fp,
          ipAddress: ip,
          reason: `Aynı cihazda ${sec.deviceUsers[fp].length} hesap tespit edildi`
        });
      }
    }
  }

  if (ip && userId && !isLoopbackIp(ip)) {
    if (!Array.isArray(sec.ipUsers[ip])) sec.ipUsers[ip] = [];
    if (!sec.ipUsers[ip].includes(userId)) {
      sec.ipUsers[ip].push(userId);
      if (sec.ipUsers[ip].length > 3) {
        recordBlockedEvent(store, {
          eventType: 'MULTI_ACCOUNT_IP_FARM',
          userId,
          ipAddress: ip,
          reason: `Aynı IP üzerinde ${sec.ipUsers[ip].length} hesap tespit edildi`
        });
      }
    }
  }

  const deviceAccountCount = fp ? (sec.deviceUsers[fp]?.length || 0) : 0;
  const ipAccountCount = (ip && !isLoopbackIp(ip)) ? (sec.ipUsers[ip]?.length || 0) : 0;
  return {
    ok: true,
    multiDevice: deviceAccountCount > 1,
    multiIp: ipAccountCount > 3,
    deviceAccountCount,
    ipAccountCount
  };
}

export function validateReferralAntiCheat(store, {
  partnerId,
  referredUserId,
  partnerIp = '',
  referredIp = '',
  partnerDevice = '',
  referredDevice = '',
  maxDailyInvites = 5,
  nowMs = Date.now()
}) {
  const sec = ensureSecurityState(store);

  if (partnerId === referredUserId) {
    recordBlockedEvent(store, { eventType: 'REFERRAL_SELF', userId: partnerId, reason: 'Kendi kendine davet denemesi' });
    appendAuditLog(store, { eventType: 'ANTICHEAT_REFERRAL_BLOCKED', actorId: partnerId, payload: { reason: 'self_referral', referredUserId } });
    return { ok: false, statusCode: 400, reason: 'Kullanıcı kendini davet edemez.' };
  }

  // Cihaz bazlı referans farmı kontrolü
  let sharedDevice = Boolean(partnerDevice && referredDevice && partnerDevice === referredDevice);
  if (!sharedDevice) {
    for (const users of Object.values(sec.deviceUsers)) {
      if (users.includes(partnerId) && users.includes(referredUserId)) {
        sharedDevice = true;
        break;
      }
    }
  }
  if (sharedDevice) {
    recordBlockedEvent(store, {
      eventType: 'REFERRAL_SAME_DEVICE_FARM',
      userId: partnerId,
      deviceFingerprint: referredDevice || partnerDevice,
      reason: `${partnerId} -> ${referredUserId} aynı cihazdan davet`
    });
    appendAuditLog(store, { eventType: 'ANTICHEAT_REFERRAL_BLOCKED', actorId: partnerId, payload: { reason: 'same_device', referredUserId } });
    return { ok: false, statusCode: 403, reason: 'Aynı cihazdan yapılan davetler hile koruması nedeniyle kabul edilmez.' };
  }

  // IP bazlı referans farmı kontrolü (gerçek non-loopback IP'lerde)
  const pIp = String(partnerIp || '').trim();
  const rIp = String(referredIp || '').trim();
  if (pIp && rIp && pIp === rIp && !isLoopbackIp(pIp)) {
    recordBlockedEvent(store, {
      eventType: 'REFERRAL_SAME_IP_FARM',
      userId: partnerId,
      ipAddress: rIp,
      reason: `${partnerId} -> ${referredUserId} aynı IP (${rIp})`
    });
    appendAuditLog(store, { eventType: 'ANTICHEAT_REFERRAL_BLOCKED', actorId: partnerId, payload: { reason: 'same_ip', ip: rIp, referredUserId } });
    return { ok: false, statusCode: 403, reason: 'Aynı IP ağından yapılan davetler hile koruması nedeniyle kabul edilmez.' };
  }

  // Günlük davet üst limiti (spam bot engeli)
  const dayKey = `${partnerId}:${getTodayKeyTr(nowMs)}`;
  const usedToday = Number(sec.dailyInvites[dayKey] || 0);
  if (usedToday >= maxDailyInvites) {
    recordBlockedEvent(store, {
      eventType: 'REFERRAL_DAILY_CAP',
      userId: partnerId,
      reason: `Günlük davet limiti doldu (${usedToday}/${maxDailyInvites})`
    });
    return { ok: false, statusCode: 429, reason: `Günlük davet limitine ulaştın (${maxDailyInvites}/gün). Yarın tekrar dene.` };
  }

  sec.dailyInvites[dayKey] = usedToday + 1;
  return { ok: true, usedToday: usedToday + 1, limit: maxDailyInvites };
}

export function evaluateUserTrustScore(store, userId) {
  const sec = ensureSecurityState(store);
  const user = store.users.get(userId);
  if (!user) return { score: 0, tier: 'SUSPICIOUS', flags: ['UNKNOWN_USER'] };

  let score = 20;
  const flags = [];
  if (user.authVerified) score += 25;
  if (user.turnstileVerified) score += 15;
  if (user.kycStatus === 'VERIFIED') score += 20;

  const hasOrganicActivity = store.ledgers.power.some(p =>
    p.userId === userId && (String(p.reason || '').includes('coupon') || String(p.reason || '').includes('crypto_round'))
  );
  if (hasOrganicActivity) score += 20;

  let multiDevice = false;
  for (const users of Object.values(sec.deviceUsers)) {
    if (users.includes(userId) && users.length > 1) { multiDevice = true; break; }
  }
  if (multiDevice) { score -= 45; flags.push('MULTI_DEVICE'); }

  let multiIp = false;
  for (const users of Object.values(sec.ipUsers)) {
    if (users.includes(userId) && users.length > 3) { multiIp = true; break; }
  }
  if (multiIp) { score -= 25; flags.push('MULTI_IP_FARM'); }

  const hasOpenAml = (store.amlFlags || []).some(f => f.userId === userId && f.status === 'OPEN');
  if (hasOpenAml) { score -= 35; flags.push('OPEN_AML_FLAG'); }

  if (user.banned) { score = 0; flags.push('BANNED'); }

  const clamped = Math.max(0, Math.min(100, score));
  const tier = clamped >= 70 ? 'TRUSTED' : (clamped >= 40 ? 'NORMAL' : 'SUSPICIOUS');
  return { score: clamped, tier, flags };
}

export function setUserBanStatus(store, { userId, banned, reason = '' }) {
  const user = store.users.get(userId);
  if (!user) return { ok: false, reason: 'Kullanıcı bulunamadı.' };
  user.banned = Boolean(banned);
  user.banReason = banned ? String(reason || 'Güvenlik / hile incelemesi').slice(0, 160) : null;
  appendAuditLog(store, {
    eventType: 'USER_BAN_UPDATED',
    actorId: 'admin',
    payload: { targetUserId: userId, banned: user.banned, reason: user.banReason }
  });
  return { ok: true, userId, banned: user.banned, banReason: user.banReason };
}

export function getAdminSecurityOverview(store) {
  const sec = ensureSecurityState(store);
  const multiDeviceAlerts = Object.entries(sec.deviceUsers)
    .filter(([, users]) => users.length > 1)
    .map(([device, users]) => ({ device: device.slice(0, 16), users }));
  const multiIpAlerts = Object.entries(sec.ipUsers)
    .filter(([, users]) => users.length > 3)
    .map(([ip, users]) => ({ ip, users }));

  const userTrustSummary = Array.from(store.users.values())
    .map(u => {
      const trust = evaluateUserTrustScore(store, u.id);
      return {
        userId: u.id,
        username: u.username,
        authVerified: Boolean(u.authVerified),
        banned: Boolean(u.banned),
        banReason: u.banReason || null,
        trustScore: trust.score,
        tier: trust.tier,
        flags: trust.flags
      };
    })
    .sort((a, b) => a.trustScore - b.trustScore);

  return {
    ok: true,
    blockedCount: sec.blockedEvents.length,
    recentBlockedEvents: sec.blockedEvents.slice(0, 20),
    multiDeviceAlerts,
    multiIpAlerts,
    bannedUsers: userTrustSummary.filter(u => u.banned),
    userTrustSummary
  };
}
