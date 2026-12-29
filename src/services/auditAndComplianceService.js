import crypto from 'node:crypto';
import { ensureUser } from '../db/store.js';

/**
 * 10 Yillik Degistirilemez Hash-Zincirli Audit Log (Sirbistan AML/CFT)
 */
export function appendAuditLog(store, { eventType, actorId = 'system', payload = {} }) {
  if (!store.auditChain) store.auditChain = [];
  const prevHash = store.auditChain.length > 0
    ? store.auditChain[store.auditChain.length - 1].entryHash
    : 'GENESIS_SERBIA_AML_10Y';

  const seqId = store.auditChain.length + 1;
  const createdAt = new Date().toISOString();
  const retainUntil = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString();

  const canonical = JSON.stringify({ seqId, eventType, actorId, payload, prevHash, createdAt });
  const entryHash = crypto.createHash('sha256').update(canonical).digest('hex');

  const record = { seqId, eventType, actorId, payload, prevHash, entryHash, retainUntil, createdAt };
  store.auditChain.push(record);
  return record;
}

export function verifyAuditChain(store) {
  const chain = store.auditChain || [];
  let expectedPrev = 'GENESIS_SERBIA_AML_10Y';
  for (const item of chain) {
    if (item.prevHash !== expectedPrev) {
      return { valid: false, brokenAtSeq: item.seqId, count: chain.length };
    }
    const canonical = JSON.stringify({
      seqId: item.seqId,
      eventType: item.eventType,
      actorId: item.actorId,
      payload: item.payload,
      prevHash: item.prevHash,
      createdAt: item.createdAt
    });
    const hash = crypto.createHash('sha256').update(canonical).digest('hex');
    if (hash !== item.entryHash) {
      return { valid: false, brokenAtSeq: item.seqId, count: chain.length };
    }
    expectedPrev = item.entryHash;
  }
  return { valid: true, count: chain.length };
}

/**
 * +18 Yas ve KYC Dogrulama (Kripto/Nakit cekim oncesi zorunlu)
 */
export function verifyUserKyc(store, { userId, birthDate, countryCode = 'RS', documentRef = 'KYC_OK' }) {
  const user = ensureUser(store, userId);
  const dob = new Date(birthDate);
  if (Number.isNaN(dob.getTime())) {
    return { ok: false, reason: 'Geçerli doğum tarihi (YYYY-AA-GG) gereklidir.' };
  }

  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;

  if (age < 18) {
    user.kycStatus = 'REJECTED';
    appendAuditLog(store, {
      eventType: 'KYC_REJECTED_UNDERAGE',
      actorId: userId,
      payload: { age, countryCode }
    });
    return { ok: false, reason: '18 yaş altı kullanıcılar nakit/kripto çekimi yapamaz.' };
  }

  user.kycStatus = 'VERIFIED';
  user.kycCountry = countryCode;
  user.kycVerifiedAt = now.toISOString();

  appendAuditLog(store, {
    eventType: 'KYC_VERIFIED',
    actorId: userId,
    payload: { countryCode, documentRef }
  });

  return { ok: true, userId, kycStatus: 'VERIFIED', age };
}

/**
 * Anti-Bot & APML Supheli Islem Risk Skorlama
 */
export function evaluateAmlRisk(store, { userId, amountUsd = 0, deviceFingerprint = '', ipAddress = '' }) {
  if (!store.amlFlags) store.amlFlags = [];
  if (!store.deviceIndex) store.deviceIndex = new Map();

  let riskScore = 0;
  const reasons = [];

  // Coklu hesap cihaz kontrolu
  if (deviceFingerprint) {
    const existingOwner = store.deviceIndex.get(deviceFingerprint);
    if (existingOwner && existingOwner !== userId) {
      riskScore += 55;
      reasons.push(`MULTI_ACCOUNT_DEVICE:${existingOwner}`);
    } else {
      store.deviceIndex.set(deviceFingerprint, userId);
    }
  }

  // Yuksek tekil cekim kontrolu
  if (Number(amountUsd) >= 500) {
    riskScore += 35;
    reasons.push('HIGH_SINGLE_PAYOUT');
  }

  const flagged = riskScore >= 50;
  if (flagged) {
    const flag = {
      id: `aml_${store.amlFlags.length + 1}`,
      ts: new Date().toISOString(),
      userId,
      riskScore,
      reasons,
      ipAddress,
      status: 'OPEN'
    };
    store.amlFlags.push(flag);
    appendAuditLog(store, {
      eventType: 'AML_FLAG_CREATED',
      actorId: userId,
      payload: flag
    });
    return { allowed: false, riskScore, flag };
  }

  return { allowed: true, riskScore, reasons };
}

/**
 * Sirbistan APML & Denetim Raporu Ozeti
 */
export function generateApmlComplianceReport(store) {
  const auditCheck = verifyAuditChain(store);
  const users = Array.from(store.users.values());
  return {
    generatedAt: new Date().toISOString(),
    jurisdiction: 'Republic of Serbia (Law on Digital Assets / APML)',
    retentionPolicyYears: 10,
    auditChain: auditCheck,
    usersSummary: {
      total: users.length,
      kycVerified: users.filter(u => u.kycStatus === 'VERIFIED').length
    },
    amlFlagsOpen: (store.amlFlags || []).filter(f => f.status === 'OPEN').length,
    amlFlags: store.amlFlags || [],
    treasury: store.treasury
  };
}
