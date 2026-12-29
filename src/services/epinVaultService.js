import { BILEMEZSINKI_REWARD_CATALOG, getRewardById } from '../config/rewardCatalog.js';
import { appendAuditLog } from './auditAndComplianceService.js';

/**
 * E-Pin Kod Stok Kasasi
 * - Admin toplu tedarikci kodlarini yukler (tekrar eden kodlar engellenir).
 * - /api/shop/redeem aninda stok kontrolu yapar; stok 0 ise CH/USDT/fon dusulmez.
 * - Audit loglara yalnizca maskelenmis kod (****-9X2A) yazilir.
 */
export function maskEpinCode(code) {
  const clean = String(code || '').trim();
  if (clean.length <= 4) return '****';
  return `****-${clean.slice(-4)}`;
}

export function createDefaultEpinVault(nowIso = new Date().toISOString()) {
  const seeds = [
    { rewardId: 'uc_60', code: 'DEMO-UC60-1001-A7K2' },
    { rewardId: 'uc_60', code: 'DEMO-UC60-1002-B9M4' },
    { rewardId: 'vp_375', code: 'DEMO-VP375-2001-C3P8' },
    { rewardId: 'vp_375', code: 'DEMO-VP375-2002-D5R6' },
    { rewardId: 'steam_5', code: 'DEMO-STM5-3001-E1T9' },
    { rewardId: 'steam_5', code: 'DEMO-STM5-3002-F4V2' },
    { rewardId: 'gift_media_1m', code: 'DEMO-MED1M-4001-G8W5' },
    { rewardId: 'gift_media_1m', code: 'DEMO-MED1M-4002-H2Y7' }
  ];

  return seeds.map((s, idx) => ({
    id: `pin_${idx + 1}`,
    rewardId: s.rewardId,
    code: s.code,
    batchNote: 'Demo Başlangıç Stoğu',
    status: 'AVAILABLE',
    addedAt: nowIso,
    assignedToUserId: null,
    assignedAt: null,
    redemptionId: null
  }));
}

export function ensureEpinVault(store) {
  if (!Array.isArray(store.epinVault)) {
    store.epinVault = createDefaultEpinVault();
  }
  return store.epinVault;
}

export function getEpinStockCounts(store) {
  const vault = ensureEpinVault(store);
  const counts = {};
  for (const item of BILEMEZSINKI_REWARD_CATALOG) {
    if (item.delivery === 'ANINDA_KOD') {
      counts[item.id] = 0;
    }
  }
  for (const entry of vault) {
    if (entry.status === 'AVAILABLE' && entry.rewardId in counts) {
      counts[entry.rewardId] += 1;
    }
  }
  return counts;
}

export function getAvailableEpinCount(store, rewardId) {
  const vault = ensureEpinVault(store);
  return vault.filter(e => e.rewardId === rewardId && e.status === 'AVAILABLE').length;
}

export function importEpinCodes(store, {
  rewardId,
  codes = null,
  rawCodes = '',
  batchNote = 'Admin Toplu Yükleme'
} = {}) {
  const reward = getRewardById(rewardId);
  if (!reward || reward.delivery !== 'ANINDA_KOD') {
    return { ok: false, reason: 'Geçerli bir anlık E-Pin ürünü seçilmelidir.' };
  }

  const vault = ensureEpinVault(store);
  const parsed = Array.isArray(codes)
    ? codes
    : String(rawCodes || '').split(/[\r\n,;]+/);

  const existing = new Set(vault.map(e => String(e.code).trim().toUpperCase()));
  const nowIso = new Date().toISOString();
  const cleanNote = String(batchNote || 'Admin Toplu Yükleme').trim().slice(0, 80);

  let importedCount = 0;
  let skippedDuplicates = 0;

  for (const raw of parsed) {
    const code = String(raw || '').trim();
    if (code.length < 4) continue;
    const key = code.toUpperCase();
    if (existing.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existing.add(key);
    vault.push({
      id: `pin_${vault.length + 1}`,
      rewardId,
      code,
      batchNote: cleanNote,
      status: 'AVAILABLE',
      addedAt: nowIso,
      assignedToUserId: null,
      assignedAt: null,
      redemptionId: null
    });
    importedCount += 1;
  }

  if (importedCount === 0) {
    return {
      ok: false,
      skippedDuplicates,
      reason: skippedDuplicates > 0
        ? 'Girilen kodların tamamı stokta zaten mevcut.'
        : 'En az 1 geçerli kod (min. 4 karakter) girilmelidir.'
    };
  }

  appendAuditLog(store, {
    eventType: 'EPIN_VAULT_IMPORTED',
    actorId: 'admin',
    payload: {
      rewardId,
      importedCount,
      skippedDuplicates,
      batchNote: cleanNote
    }
  });

  return {
    ok: true,
    rewardId,
    importedCount,
    skippedDuplicates,
    stockCounts: getEpinStockCounts(store)
  };
}

export function assignNextEpinCode(store, { rewardId, userId, redemptionId }) {
  const vault = ensureEpinVault(store);
  const entry = vault.find(e => e.rewardId === rewardId && e.status === 'AVAILABLE');
  if (!entry) {
    return { ok: false, outOfStock: true };
  }

  entry.status = 'ASSIGNED';
  entry.assignedToUserId = userId;
  entry.assignedAt = new Date().toISOString();
  entry.redemptionId = redemptionId || null;

  return {
    ok: true,
    code: entry.code,
    maskedCode: maskEpinCode(entry.code),
    vaultId: entry.id
  };
}

export function getUserDeliveredCodes(store, userId = 'u_demo') {
  const vault = ensureEpinVault(store);
  const codes = vault
    .filter(e => e.status === 'ASSIGNED' && e.assignedToUserId === userId)
    .sort((a, b) => new Date(b.assignedAt || 0).getTime() - new Date(a.assignedAt || 0).getTime())
    .map(e => {
      const reward = getRewardById(e.rewardId);
      return {
        id: e.id,
        rewardId: e.rewardId,
        title: reward ? reward.title : e.rewardId,
        code: e.code,
        maskedCode: maskEpinCode(e.code),
        assignedAt: e.assignedAt,
        redemptionId: e.redemptionId
      };
    });

  return { ok: true, userId, codes };
}

export function getAdminEpinVaultSummary(store) {
  const vault = ensureEpinVault(store);
  const stockCounts = getEpinStockCounts(store);
  const lowStockRewards = Object.entries(stockCounts)
    .filter(([, count]) => count <= 1)
    .map(([rewardId, count]) => ({ rewardId, count }));

  const items = [...vault]
    .reverse()
    .map(e => ({
      id: e.id,
      rewardId: e.rewardId,
      maskedCode: maskEpinCode(e.code),
      status: e.status,
      batchNote: e.batchNote,
      addedAt: e.addedAt,
      assignedToUserId: e.assignedToUserId,
      assignedAt: e.assignedAt
    }));

  const totalAvailable = vault.filter(e => e.status === 'AVAILABLE').length;
  const totalAssigned = vault.filter(e => e.status === 'ASSIGNED').length;

  return {
    ok: true,
    stockCounts,
    lowStockRewards,
    totalAvailable,
    totalAssigned,
    items
  };
}
