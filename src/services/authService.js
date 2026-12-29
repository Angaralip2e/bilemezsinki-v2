import crypto from 'node:crypto';
import { ensureUser } from '../db/store.js';
import { appendAuditLog } from './auditAndComplianceService.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function b64urlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function b64urlDecode(str) {
  const padded = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

function ensureAuthState(store) {
  if (!store.authCredentials || typeof store.authCredentials !== 'object') {
    store.authCredentials = {};
  }
  if (!(store.revokedTokens instanceof Set)) {
    store.revokedTokens = new Set(Array.isArray(store.revokedTokens) ? store.revokedTokens : []);
  }
  if (!(store.authSessions instanceof Map)) {
    store.authSessions = new Map();
  }
}

function toSafeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email || null,
    isPro: Boolean(user.isPro),
    streakDays: user.streakDays || 1,
    basePower: user.basePower || 0,
    chPoints: user.chPoints || 0,
    usdtAvailable: user.usdtAvailable || 0,
    usdtPending: user.usdtPending || 0,
    kycStatus: user.kycStatus || 'UNVERIFIED',
    authVerified: Boolean(user.authVerified),
    turnstileVerified: Boolean(user.turnstileVerified),
    ssoProvider: user.ssoProvider || null,
    banned: Boolean(user.banned)
  };
}

export function hashPassword(password, salt = null) {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), actualSalt, 32).toString('hex');
  return `${actualSalt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !String(storedHash).includes(':')) return false;
  const [salt, expectedHex] = String(storedHash).split(':');
  if (!salt || !expectedHex) return false;
  const actualHex = crypto.scryptSync(String(password), salt, 32).toString('hex');
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function issueSessionToken(store, { userId, role = 'user', ttlSec = 7 * 86400 }, secret) {
  ensureAuthState(store);
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + Math.max(60, Number(ttlSec) || 7 * 86400);
  const jti = crypto.randomBytes(12).toString('hex');
  const payload = { v: 1, jti, userId, role, iat: nowSec, exp };
  const payloadB64 = b64urlEncode(JSON.stringify(payload));
  const sigB64 = b64urlEncode(
    crypto.createHmac('sha256', String(secret)).update(`v1.${payloadB64}`).digest()
  );
  const token = `v1.${payloadB64}.${sigB64}`;
  store.authSessions.set(jti, { jti, userId, role, exp, revoked: false });
  return { token, expiresAt: new Date(exp * 1000).toISOString(), jti };
}

export function verifySessionToken(store, token, secret) {
  ensureAuthState(store);
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'Oturum anahtarı eksik.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    return { ok: false, reason: 'Geçersiz oturum anahtarı biçimi.' };
  }
  const [, payloadB64, sigB64] = parts;
  const expectedSig = b64urlEncode(
    crypto.createHmac('sha256', String(secret)).update(`v1.${payloadB64}`).digest()
  );
  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'Oturum imzası doğrulanamadı.' };
  }

  let payload;
  try {
    payload = JSON.parse(b64urlDecode(payloadB64));
  } catch {
    return { ok: false, reason: 'Oturum verisi okunamadı.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload || !payload.userId || !payload.jti || (payload.exp || 0) <= nowSec) {
    return { ok: false, reason: 'Oturum süresi dolmuş; lütfen tekrar giriş yapın.' };
  }
  if (store.revokedTokens.has(payload.jti)) {
    return { ok: false, reason: 'Oturum sonlandırılmış; lütfen tekrar giriş yapın.' };
  }
  const user = store.users.get(payload.userId);
  if (user && user.banned) {
    return { ok: false, banned: true, reason: 'Hesabınız güvenlik incelemesi nedeniyle askıya alındı.' };
  }

  return { ok: true, userId: payload.userId, role: payload.role || 'user', jti: payload.jti };
}

export function revokeSessionToken(store, token, secret) {
  ensureAuthState(store);
  const check = verifySessionToken(store, token, secret);
  if (check.jti) {
    store.revokedTokens.add(check.jti);
    const sess = store.authSessions.get(check.jti);
    if (sess) sess.revoked = true;
    return { ok: true, revokedJti: check.jti };
  }
  return { ok: true, alreadyInvalid: true };
}

export function registerAccount(store, {
  email,
  username,
  password,
  deviceFingerprint = '',
  ipAddress = '',
  turnstileVerified = false,
  secret
}) {
  ensureAuthState(store);
  const emailLower = String(email || '').trim().toLowerCase();
  const cleanName = String(username || '').trim();
  const rawPass = String(password || '');

  if (!EMAIL_RE.test(emailLower)) {
    return { ok: false, statusCode: 400, reason: 'Geçerli bir e-posta adresi girilmelidir.' };
  }
  if (cleanName.length < 2 || cleanName.length > 28) {
    return { ok: false, statusCode: 400, reason: 'Kullanıcı adı 2-28 karakter olmalıdır.' };
  }
  if (rawPass.length < 8) {
    return { ok: false, statusCode: 400, reason: 'Şifre en az 8 karakter olmalıdır.' };
  }
  if (store.authCredentials[emailLower]) {
    return { ok: false, statusCode: 400, reason: 'Bu e-posta adresiyle zaten bir hesap mevcut.' };
  }

  const userId = `u_${crypto.randomBytes(6).toString('hex')}`;
  const user = ensureUser(store, userId, cleanName);
  user.email = emailLower;
  user.authVerified = true;
  user.turnstileVerified = Boolean(turnstileVerified);
  user.createdIp = ipAddress || '';
  user.deviceFingerprint = deviceFingerprint || '';
  user.lastActiveAt = new Date().toISOString();

  store.authCredentials[emailLower] = {
    userId,
    email: emailLower,
    passwordHash: hashPassword(rawPass),
    provider: 'local',
    createdAt: new Date().toISOString()
  };

  appendAuditLog(store, {
    eventType: 'USER_REGISTERED',
    actorId: userId,
    payload: { email: emailLower, username: cleanName, provider: 'local', turnstileVerified: Boolean(turnstileVerified) }
  });

  const session = issueSessionToken(store, { userId, role: 'user' }, secret);
  return {
    ok: true,
    user: toSafeUser(user),
    token: session.token,
    expiresAt: session.expiresAt
  };
}

export function loginAccount(store, { email, password, secret }) {
  ensureAuthState(store);
  const emailLower = String(email || '').trim().toLowerCase();
  const cred = store.authCredentials[emailLower];
  if (!cred || !verifyPassword(password, cred.passwordHash)) {
    return { ok: false, statusCode: 401, reason: 'E-posta veya şifre hatalı.' };
  }

  const user = store.users.get(cred.userId);
  if (!user) {
    return { ok: false, statusCode: 401, reason: 'Kullanıcı hesabı bulunamadı.' };
  }
  if (user.banned) {
    return { ok: false, statusCode: 403, reason: 'Hesabınız güvenlik incelemesi nedeniyle askıya alındı.' };
  }

  user.lastActiveAt = new Date().toISOString();
  appendAuditLog(store, {
    eventType: 'USER_LOGIN',
    actorId: user.id,
    payload: { email: emailLower, provider: 'local' }
  });

  const session = issueSessionToken(store, { userId: user.id, role: 'user' }, secret);
  return {
    ok: true,
    user: toSafeUser(user),
    token: session.token,
    expiresAt: session.expiresAt
  };
}

export function signBilemezsinkiSsoPayload({ externalUserId, username, email = '', timestamp }, ssoSecret) {
  const canonical = `${String(externalUserId).trim()}:${String(username).trim()}:${String(email || '').trim().toLowerCase()}:${String(timestamp)}`;
  return crypto.createHmac('sha256', String(ssoSecret)).update(canonical).digest('hex');
}

export function loginWithBilemezsinkiSso(store, {
  externalUserId,
  username,
  email = '',
  timestamp,
  signature,
  ssoSecret,
  jwtSecret,
  nowMs = Date.now()
}) {
  ensureAuthState(store);
  const extId = String(externalUserId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanName = String(username || '').trim().slice(0, 28);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const ts = Number(timestamp);

  if (!extId || cleanName.length < 2 || !Number.isFinite(ts) || !signature) {
    return { ok: false, statusCode: 400, reason: 'Eksik bilemezsinki.com SSO bilgisi.' };
  }
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - ts) > 300) {
    return { ok: false, statusCode: 401, reason: 'SSO oturum imzasının süresi dolmuş (anti-replay).' };
  }

  const expectedHex = signBilemezsinkiSsoPayload({ externalUserId: extId, username: cleanName, email: cleanEmail, timestamp: ts }, ssoSecret);
  const a = Buffer.from(String(signature), 'utf8');
  const b = Buffer.from(expectedHex, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, statusCode: 401, reason: 'Geçersiz bilemezsinki.com SSO imzası.' };
  }

  const userId = `bs_${extId}`;
  const user = ensureUser(store, userId, cleanName);
  if (user.banned) {
    return { ok: false, statusCode: 403, reason: 'Hesabınız güvenlik incelemesi nedeniyle askıya alındı.' };
  }
  user.username = cleanName;
  if (cleanEmail) user.email = cleanEmail;
  user.authVerified = true;
  user.ssoProvider = 'bilemezsinki';
  user.lastActiveAt = new Date().toISOString();

  appendAuditLog(store, {
    eventType: 'USER_SSO_LOGIN',
    actorId: userId,
    payload: { provider: 'bilemezsinki', externalUserId: extId }
  });

  const session = issueSessionToken(store, { userId, role: 'user' }, jwtSecret);
  return {
    ok: true,
    user: toSafeUser(user),
    token: session.token,
    expiresAt: session.expiresAt
  };
}
