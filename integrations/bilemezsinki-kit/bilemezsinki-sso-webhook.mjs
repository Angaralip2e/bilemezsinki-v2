import crypto from 'node:crypto';

/**
 * Bilemezsinki 2.0 — Node.js ESM Tek-Tik SSO ve Kupon Webhook Entegrasyon Kiti
 * Sifir harici bagimlilik; authService.js imza formatiyla birebir uyumludur.
 */
export function createBilemezsinkiSsoUrl({
  v2BaseUrl,
  ssoSecret,
  externalUserId,
  username,
  email = '',
  nextPath = '/',
  timestampSec = Math.floor(Date.now() / 1000)
}) {
  const extId = String(externalUserId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanUser = String(username || '').trim().slice(0, 28);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const ts = Number(timestampSec);

  const canonical = `${extId}:${cleanUser}:${cleanEmail}:${ts}`;
  const sig = crypto.createHmac('sha256', String(ssoSecret)).update(canonical).digest('hex');

  const safeNext = (typeof nextPath === 'string' && nextPath.startsWith('/') && !nextPath.startsWith('//'))
    ? nextPath
    : '/';

  const qs = new URLSearchParams({
    uid: extId,
    user: cleanUser,
    email: cleanEmail,
    ts: String(ts),
    sig,
    next: safeNext
  });

  return `${String(v2BaseUrl || '').replace(/\/+$/, '')}/sso/bilemezsinki?${qs.toString()}`;
}

export async function sendCouponSettledWebhook({
  v2BaseUrl,
  webhookSecret,
  payload,
  fetchImpl = globalThis.fetch
}) {
  const rawBody = JSON.stringify(payload || {});
  const sig = crypto.createHmac('sha256', String(webhookSecret)).update(rawBody).digest('hex');
  const url = `${String(v2BaseUrl || '').replace(/\/+$/, '')}/api/webhook/coupon-settled`;

  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Bilemezsinki-Signature': sig
    },
    body: rawBody
  });

  const body = await resp.json().catch(() => null);
  return {
    ok: resp.ok,
    status: resp.status,
    body
  };
}
