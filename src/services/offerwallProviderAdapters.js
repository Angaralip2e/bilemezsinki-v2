import crypto from 'node:crypto';
import { signWebhookPayload } from '../addonEngine.js';
import { processOfferwallPostback } from './offerwallPostbackService.js';

function safeHexEqual(aStr, bStr) {
  const a = Buffer.from(String(aStr || '').toLowerCase(), 'utf8');
  const b = Buffer.from(String(bStr || '').toLowerCase(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function forwardToOfferwallCore(store, internalOfferwallSecret, payload) {
  const rawBody = JSON.stringify(payload);
  const signature = signWebhookPayload(rawBody, internalOfferwallSecret);
  return processOfferwallPostback(store, {
    rawBody,
    signature,
    secret: internalOfferwallSecret,
    payload
  });
}

export function signBitlabsQuery(canonicalWithoutHash, secret) {
  return crypto.createHmac('sha1', String(secret)).update(String(canonicalWithoutHash)).digest('hex');
}

export function signCpxHash(transId, secret) {
  return crypto.createHash('md5').update(`${String(transId)}-${String(secret)}`).digest('hex');
}

export function signToroxSig(oid, userId, secret) {
  return crypto.createHash('md5').update(`${String(oid)}-${String(userId)}-${String(secret)}`).digest('hex');
}

/**
 * BitLabs S2S GET Postback adaptoru (HMAC-SHA1 dogrulamali).
 */
export function processBitlabsGetPostback(store, {
  searchParams,
  fullUrl = '',
  bitlabsSecret = '',
  internalOfferwallSecret = ''
}) {
  if (!bitlabsSecret) {
    return { ok: false, statusCode: 503, reason: 'BITLABS_SECRET tanımlı değil.' };
  }
  const hash = searchParams.get('hash') || '';
  if (!hash) {
    return { ok: false, statusCode: 401, reason: 'BitLabs hash parametresi eksik.' };
  }

  const strippedFull = String(fullUrl || '')
    .replace(/([?&])hash=[^&]*&?/i, (m, sep) => (m.endsWith('&') ? sep : ''))
    .replace(/[?&]$/, '');

  const rawParams = new URLSearchParams(searchParams);
  rawParams.delete('hash');
  const queryWithoutHash = rawParams.toString();

  const matchesFull = strippedFull ? safeHexEqual(hash, signBitlabsQuery(strippedFull, bitlabsSecret)) : false;
  const matchesQuery = safeHexEqual(hash, signBitlabsQuery(queryWithoutHash, bitlabsSecret));
  if (!matchesFull && !matchesQuery) {
    return { ok: false, statusCode: 401, reason: 'Geçersiz BitLabs HMAC-SHA1 imzası.' };
  }

  const userId = String(searchParams.get('uid') || '').trim();
  const transactionId = String(searchParams.get('tx') || '').trim();
  const rawUsdStr = searchParams.get('raw') ?? searchParams.get('val') ?? '';
  const rawUsd = Number(rawUsdStr);
  if (!userId || !transactionId || !Number.isFinite(rawUsd)) {
    return { ok: false, statusCode: 400, reason: 'Eksik BitLabs parametreleri (uid, tx, raw/val).' };
  }

  const type = String(searchParams.get('type') || '').trim().toUpperCase();
  const isChargeback = type === 'RECONCILIATION' || type === 'CHARGEBACK' || rawUsd < 0;
  const offerTitle = searchParams.get('offer_name') || searchParams.get('offer_title') || 'BitLabs Görevi';

  return forwardToOfferwallCore(store, internalOfferwallSecret, {
    transactionId,
    userId,
    provider: 'BitLabs',
    grossUsd: Math.abs(rawUsd),
    status: isChargeback ? 'CHARGEBACK' : 'COMPLETED',
    offerTitle
  });
}

/**
 * CPX Research S2S GET Postback adaptoru (MD5(trans_id-secret) dogrulamali).
 */
export function processCpxGetPostback(store, {
  searchParams,
  cpxSecret = '',
  internalOfferwallSecret = ''
}) {
  if (!cpxSecret) {
    return { ok: false, statusCode: 503, reason: 'CPX_SECRET tanımlı değil.' };
  }
  const hash = searchParams.get('hash') || '';
  const transactionId = String(searchParams.get('trans_id') || '').trim();
  if (!hash || !transactionId) {
    return { ok: false, statusCode: 401, reason: 'CPX hash veya trans_id parametresi eksik.' };
  }

  const expected = signCpxHash(transactionId, cpxSecret);
  if (!safeHexEqual(hash, expected)) {
    return { ok: false, statusCode: 401, reason: 'Geçersiz CPX Research imzası.' };
  }

  const userId = String(searchParams.get('user_id') || '').trim();
  const rawUsdStr = searchParams.get('amount_usd') ?? searchParams.get('amount_local') ?? '';
  const rawUsd = Number(rawUsdStr);
  if (!userId || !Number.isFinite(rawUsd)) {
    return { ok: false, statusCode: 400, reason: 'Eksik CPX parametreleri (user_id, amount_usd).' };
  }

  const st = String(searchParams.get('status') || '1').trim().toLowerCase();
  const isChargeback = st === '2' || st === '-1' || st === 'reversed' || rawUsd < 0;
  const offerTitle = searchParams.get('offer_name') || 'CPX Research Anketi';

  return forwardToOfferwallCore(store, internalOfferwallSecret, {
    transactionId,
    userId,
    provider: 'CPXResearch',
    grossUsd: Math.abs(rawUsd),
    status: isChargeback ? 'CHARGEBACK' : 'COMPLETED',
    offerTitle
  });
}

/**
 * Torox S2S GET Postback adaptoru (MD5(oid-user_id-secret) dogrulamali).
 */
export function processToroxGetPostback(store, {
  searchParams,
  toroxSecret = '',
  internalOfferwallSecret = ''
}) {
  if (!toroxSecret) {
    return { ok: false, statusCode: 503, reason: 'TOROX_SECRET tanımlı değil.' };
  }
  const sig = searchParams.get('sig') || '';
  const transactionId = String(searchParams.get('oid') || '').trim();
  const userId = String(searchParams.get('user_id') || '').trim();
  if (!sig || !transactionId || !userId) {
    return { ok: false, statusCode: 401, reason: 'Torox sig, oid veya user_id parametresi eksik.' };
  }

  const expected = signToroxSig(transactionId, userId, toroxSecret);
  if (!safeHexEqual(sig, expected)) {
    return { ok: false, statusCode: 401, reason: 'Geçersiz Torox imzası.' };
  }

  const rawUsdStr = searchParams.get('payout') ?? searchParams.get('amount') ?? '';
  const rawUsd = Number(rawUsdStr);
  if (!Number.isFinite(rawUsd)) {
    return { ok: false, statusCode: 400, reason: 'Eksik Torox payout/amount parametresi.' };
  }

  const offerTitle = searchParams.get('offer_name') || 'Torox Görevi';
  return forwardToOfferwallCore(store, internalOfferwallSecret, {
    transactionId,
    userId,
    provider: 'Torox',
    grossUsd: Math.abs(rawUsd),
    status: rawUsd < 0 ? 'CHARGEBACK' : 'COMPLETED',
    offerTitle
  });
}
