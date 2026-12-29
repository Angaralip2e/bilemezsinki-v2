import { addUsdtLedger, ensureUser, HIGH_MARGIN_SPLITS } from '../db/store.js';
import { verifyWebhookSignature } from '../addonEngine.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';
import { appendAuditLog } from './auditAndComplianceService.js';
import { clawbackHeldOfferwall, createOfferwallHold, resolveOfferwallHoldDays } from './escrowHoldService.js';

/**
 * Offerwall S2S Postback Isleyici (BitLabs / Torox / Lootably modeli)
 * - HMAC-SHA256 imza dogrulamasi
 * - COMPLETED: %60 kasa net kar, %10 rezerv, %22.5 KP havuzu, %7.5 CH & Partner fonu
 *   ($2-$4.99 -> 14 gun hold, >=$5 -> 30 gun hold; usdtPending'e alinir)
 * - CHARGEBACK: Once kilitli Hold bakiyesinden geri alinir; yoksa usdtAvailable'dan dusulur + 10Y audit log
 */
export function processOfferwallPostback(store, {
  rawBody,
  signature,
  secret,
  payload
}) {
  if (!verifyWebhookSignature(rawBody, signature, secret)) {
    return { ok: false, statusCode: 401, reason: 'Geçersiz Offerwall S2S imzası.' };
  }

  const { transactionId, userId, provider = 'Offerwall', grossUsd, status = 'COMPLETED', offerTitle = '', skipHold = false } = payload || {};
  if (!transactionId || !userId || !Number.isFinite(Number(grossUsd))) {
    return { ok: false, statusCode: 400, reason: 'Eksik Offerwall postback alanı.' };
  }

  const user = ensureUser(store, userId);
  user.lastActiveAt = new Date().toISOString();

  if (status === 'CHARGEBACK') {
    const cbEventId = `ow_cb_${transactionId}`;
    if (store.processedEvents.has(cbEventId)) {
      return { ok: true, statusCode: 200, duplicate: true };
    }
    store.processedEvents.add(cbEventId);

    const heldCb = clawbackHeldOfferwall(store, { transactionId, userId });
    if (heldCb.found) {
      appendAuditLog(store, {
        eventType: 'OFFERWALL_CHARGEBACK',
        actorId: userId,
        payload: { provider, transactionId, clawbackUsd: heldCb.clawbackUsd, fromHold: true }
      });
      return { ok: true, statusCode: 200, action: 'CHARGEBACK_APPLIED', fromHold: true, clawbackUsd: heldCb.clawbackUsd };
    }

    const clawbackUsd = Number((Number(grossUsd) * HIGH_MARGIN_SPLITS.offerwall.kpPool * 0.60).toFixed(6));
    addUsdtLedger(store, {
      userId,
      deltaAvailable: -clawbackUsd,
      reason: `offerwall_chargeback:${provider}:${transactionId}`,
      refId: cbEventId
    });
    appendAuditLog(store, {
      eventType: 'OFFERWALL_CHARGEBACK',
      actorId: userId,
      payload: { provider, transactionId, clawbackUsd, fromHold: false }
    });
    return { ok: true, statusCode: 200, action: 'CHARGEBACK_APPLIED', fromHold: false, clawbackUsd };
  }

  const gross = Number(grossUsd);
  const holdDays = skipHold ? 0 : resolveOfferwallHoldDays(gross);
  const res = recordExternalRevenue(store, {
    eventId: `ow_${provider}_${transactionId}`,
    channel: 'offerwall',
    grossUsd: gross,
    userId,
    directOfferwallBonus: true,
    holdDirectBonus: holdDays > 0,
    note: `${provider}:${offerTitle}`
  });

  let hold = null;
  if (!res.duplicate && holdDays > 0 && res.record.directUserPart > 0) {
    hold = createOfferwallHold(store, {
      transactionId,
      eventId: res.record.eventId,
      userId,
      provider,
      offerTitle,
      grossUsd: gross,
      amountUsd: res.record.directUserPart,
      holdDays
    });
  }

  if (!res.duplicate) {
    appendAuditLog(store, {
      eventType: 'OFFERWALL_POSTBACK_COMPLETED',
      actorId: userId,
      payload: { provider, transactionId, grossUsd: gross, holdDays }
    });
  }

  return { ok: true, statusCode: 200, ...res, holdDays, hold };
}
