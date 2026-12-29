import { addUsdtLedger } from '../db/store.js';
import { appendAuditLog } from './auditAndComplianceService.js';

/**
 * Offerwall 14-30 Gun Hold (Escrow) Kilidi
 * - < $2.00 brut gorev: aninda onay (0 gun hold)
 * - $2.00 - $4.99 brut gorev: 14 gun guvenlik beklemesi (usdtPending)
 * - >= $5.00 brut gorev: 30 gun guvenlik beklemesi (usdtPending)
 * Chargeback gelirse kullanilabilir bakiyeden degil dogrudan kilitli hold'dan geri alinir.
 */
export function resolveOfferwallHoldDays(grossUsd) {
  const gross = Number(grossUsd) || 0;
  if (gross >= 5.0) return 30;
  if (gross >= 2.0) return 14;
  return 0;
}

export function createOfferwallHold(store, {
  transactionId,
  eventId = null,
  userId,
  provider = 'Offerwall',
  offerTitle = '',
  grossUsd,
  amountUsd,
  holdDays,
  nowMs = Date.now()
}) {
  if (!Array.isArray(store.escrowHolds)) store.escrowHolds = [];
  const amt = Number(Number(amountUsd).toFixed(6));
  const days = Math.max(1, Math.floor(Number(holdDays) || 14));
  const createdIso = new Date(nowMs).toISOString();
  const releaseIso = new Date(nowMs + days * 86400000).toISOString();

  const hold = {
    id: `hold_${store.escrowHolds.length + 1}`,
    transactionId: String(transactionId || eventId || `tx_${nowMs}`),
    eventId: eventId || `hold_evt_${nowMs}`,
    userId,
    provider,
    offerTitle: offerTitle || `${provider} Görevi`,
    grossUsd: Number(Number(grossUsd).toFixed(4)),
    amountUsd: amt,
    kpAmount: Math.round(amt * 100),
    holdDays: days,
    status: 'HELD',
    createdAt: createdIso,
    releaseAt: releaseIso,
    resolvedAt: null
  };

  addUsdtLedger(store, {
    userId,
    deltaPending: amt,
    reason: `offerwall_hold:${hold.offerTitle}`,
    refId: hold.eventId
  });

  store.escrowHolds.push(hold);

  appendAuditLog(store, {
    eventType: 'OFFERWALL_HOLD_CREATED',
    actorId: userId,
    payload: {
      holdId: hold.id,
      transactionId: hold.transactionId,
      provider,
      grossUsd: hold.grossUsd,
      amountUsd: hold.amountUsd,
      holdDays: hold.holdDays,
      releaseAt: hold.releaseAt
    }
  });

  return hold;
}

export function clawbackHeldOfferwall(store, { transactionId, userId = null }) {
  if (!Array.isArray(store.escrowHolds)) return { found: false };
  const hold = store.escrowHolds.find(h =>
    h.status === 'HELD' &&
    String(h.transactionId) === String(transactionId) &&
    (!userId || h.userId === userId)
  );
  if (!hold) return { found: false };

  hold.status = 'CLAWED_BACK';
  hold.resolvedAt = new Date().toISOString();

  addUsdtLedger(store, {
    userId: hold.userId,
    deltaPending: -hold.amountUsd,
    reason: `offerwall_hold_chargeback:${hold.transactionId}`,
    refId: hold.id
  });

  return { found: true, hold, clawbackUsd: hold.amountUsd };
}

export function releaseMaturedHolds(store, { nowMs = Date.now(), holdId = null, force = false } = {}) {
  if (!Array.isArray(store.escrowHolds)) store.escrowHolds = [];
  const releasedHolds = [];
  let releasedUsd = 0;

  for (const h of store.escrowHolds) {
    if (h.status !== 'HELD') continue;
    if (holdId && h.id !== holdId) continue;
    const matured = new Date(h.releaseAt).getTime() <= nowMs;
    if (!force && !matured) continue;

    addUsdtLedger(store, {
      userId: h.userId,
      deltaPending: -h.amountUsd,
      deltaAvailable: h.amountUsd,
      reason: `offerwall_hold_released:${h.transactionId}`,
      refId: h.id
    });

    h.status = 'RELEASED';
    h.resolvedAt = new Date(nowMs).toISOString();
    releasedUsd = Number((releasedUsd + h.amountUsd).toFixed(6));
    releasedHolds.push(h);

    appendAuditLog(store, {
      eventType: 'OFFERWALL_HOLD_RELEASED',
      actorId: h.userId,
      payload: {
        holdId: h.id,
        transactionId: h.transactionId,
        amountUsd: h.amountUsd,
        forced: Boolean(force && !matured)
      }
    });
  }

  return {
    ok: true,
    releasedCount: releasedHolds.length,
    releasedUsd,
    releasedHolds
  };
}

export function getUserHoldsOverview(store, userId = 'u_demo') {
  const all = Array.isArray(store.escrowHolds) ? store.escrowHolds : [];
  const mine = all
    .filter(h => h.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const activeHolds = mine.filter(h => h.status === 'HELD');
  const history = mine.filter(h => h.status !== 'HELD');
  const pendingUsd = Number(activeHolds.reduce((s, h) => s + h.amountUsd, 0).toFixed(6));

  return {
    ok: true,
    userId,
    pendingUsd,
    pendingKp: Math.round(pendingUsd * 100),
    activeHolds,
    history
  };
}

export function getAdminHoldsOverview(store) {
  const all = Array.isArray(store.escrowHolds) ? [...store.escrowHolds] : [];
  all.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const active = all.filter(h => h.status === 'HELD');
  const totalHeldUsd = Number(active.reduce((s, h) => s + h.amountUsd, 0).toFixed(6));

  return {
    ok: true,
    totalHeldUsd,
    activeCount: active.length,
    holds: all
  };
}
