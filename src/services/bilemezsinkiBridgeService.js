import { ensureUser } from '../db/store.js';
import { appendAuditLog } from './auditAndComplianceService.js';

const DEFAULT_FIELD_ALIASES = {
  externalUserId: ['id', 'user_id', 'userId', 'uid', 'uye_id', 'externalUserId', 'external_user_id'],
  username: ['username', 'nick', 'kullanici_adi', 'kullanici', 'name', 'ad', 'displayName'],
  email: ['email', 'eposta', 'e_posta', 'mail'],
  chPoints: ['ch', 'ch_points', 'chPoints', 'cep_harcligi', 'bakiye', 'coins', 'coin'],
  basePower: ['base_power', 'basePower', 'gp', 'puan', 'points', 'score', 'toplam_puan'],
  streakDays: ['streak', 'streak_days', 'streakDays', 'seri'],
  isPro: ['is_pro', 'isPro', 'pro']
};

function parseCsvLine(line, delimiter) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Virgul (,) veya noktali virgul (;) ayiricili CSV metnini nesne dizisine donusturur.
 */
export function parseCsvRows(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const commaCount = (headerLine.match(/,/g) || []).length;
  const semiCount = (headerLine.match(/;/g) || []).length;
  const delimiter = semiCount > commaCount ? ';' : ',';

  const headers = parseCsvLine(headerLine, delimiter).map(h => h.replace(/^\uFEFF/, '').trim());
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i], delimiter);
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    rows.push(obj);
  }
  return rows;
}

function pickFieldValue(row, targetKey, fieldMap = {}) {
  if (!row || typeof row !== 'object') return undefined;
  const explicitKey = fieldMap[targetKey];
  if (explicitKey && explicitKey in row) return row[explicitKey];

  const aliases = DEFAULT_FIELD_ALIASES[targetKey] || [];
  for (const key of aliases) {
    if (key in row && row[key] !== undefined && row[key] !== '') return row[key];
  }
  const lowerMap = {};
  for (const [k, v] of Object.entries(row)) {
    lowerMap[k.toLowerCase()] = v;
  }
  for (const key of aliases) {
    const lk = key.toLowerCase();
    if (lk in lowerMap && lowerMap[lk] !== undefined && lowerMap[lk] !== '') return lowerMap[lk];
  }
  return undefined;
}

function parseBool(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'evet' || s === 'yes' || s === 'pro';
}

function parseNum(val, fallback = 0) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  const cleaned = String(val ?? '').trim().replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Tekil bilemezsinki.com kullanici satirini deterministik `bs_<extId>` kimligine ve guvenli sinirlara esler.
 */
export function normalizeLegacyUserRow(row, fieldMap = {}, { maxChPerUser = 5000, maxPowerPerUser = 25000 } = {}) {
  const rawExt = pickFieldValue(row, 'externalUserId', fieldMap);
  const extId = String(rawExt ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!extId) {
    return { ok: false, reason: 'Eksik veya geçersiz kullanıcı ID alanı.' };
  }

  const rawName = String(pickFieldValue(row, 'username', fieldMap) ?? '').trim();
  const username = (rawName.length >= 2 ? rawName : `Uye_${extId}`).slice(0, 28);
  const rawEmail = String(pickFieldValue(row, 'email', fieldMap) ?? '').trim().toLowerCase();
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail) ? rawEmail : '';

  const rawCh = Math.max(0, Math.round(parseNum(pickFieldValue(row, 'chPoints', fieldMap), 0)));
  const rawPower = Math.max(0, Math.round(parseNum(pickFieldValue(row, 'basePower', fieldMap), 100)));
  const chCap = Math.max(0, Number(maxChPerUser) || 5000);
  const powerCap = Math.max(0, Number(maxPowerPerUser) || 25000);

  const chPoints = Math.min(chCap, rawCh);
  const basePower = Math.min(powerCap, rawPower);
  const streakDays = Math.min(365, Math.max(1, Math.round(parseNum(pickFieldValue(row, 'streakDays', fieldMap), 1))));
  const isPro = parseBool(pickFieldValue(row, 'isPro', fieldMap));

  return {
    ok: true,
    user: {
      userId: `bs_${extId}`,
      externalUserId: extId,
      username,
      email,
      chPoints,
      chClamped: rawCh > chCap,
      rawCh,
      basePower,
      streakDays,
      isPro
    }
  };
}

/**
 * Bilemezsinki.com kullanici gocu (CSV veya JSON):
 * - Deterministik bs_<extId> kimligi ile SSO girisiyle birebir eslesir.
 * - Kasa Zirhi: Asla usdtAvailable, usdtPending veya treasury geliri uretmez.
 * - dryRun: true ise store uzerinde hicbir degisiklik yapmadan onizleme raporu dondurur.
 */
export function importLegacyUsers(store, {
  rows = null,
  csvText = '',
  fieldMap = {},
  dryRun = false,
  maxChPerUser = 5000,
  maxPowerPerUser = 25000,
  sourceLabel = 'bilemezsinki.com'
} = {}) {
  const inputRows = Array.isArray(rows) && rows.length > 0
    ? rows
    : (csvText ? parseCsvRows(csvText) : []);

  if (!inputRows.length) {
    return { ok: false, reason: 'Aktarılacak geçerli kullanıcı satırı (JSON veya CSV) bulunamadı.' };
  }

  let createdCount = 0;
  let updatedCount = 0;
  let skippedInvalidCount = 0;
  let clampedChUsers = 0;
  let totalImportedCh = 0;
  let totalImportedPower = 0;
  const sampleUsers = [];
  const errors = [];
  const seenInBatch = new Set();
  const nowIso = new Date().toISOString();

  inputRows.forEach((rawRow, idx) => {
    const norm = normalizeLegacyUserRow(rawRow, fieldMap, { maxChPerUser, maxPowerPerUser });
    if (!norm.ok) {
      skippedInvalidCount += 1;
      if (errors.length < 20) errors.push(`Satır ${idx + 1}: ${norm.reason}`);
      return;
    }

    const u = norm.user;
    if (seenInBatch.has(u.userId)) {
      updatedCount += 1;
      return;
    }
    seenInBatch.add(u.userId);

    const existed = store.users.has(u.userId);
    if (existed) updatedCount += 1;
    else createdCount += 1;

    if (u.chClamped) clampedChUsers += 1;
    totalImportedCh += u.chPoints;
    totalImportedPower += u.basePower;

    if (sampleUsers.length < 10) {
      sampleUsers.push({
        userId: u.userId,
        externalUserId: u.externalUserId,
        username: u.username,
        chPoints: u.chPoints,
        basePower: u.basePower,
        streakDays: u.streakDays,
        chClamped: u.chClamped
      });
    }

    if (!dryRun) {
      const target = ensureUser(store, u.userId, u.username);
      target.username = u.username;
      if (u.email) target.email = u.email;
      target.ssoProvider = 'bilemezsinki';
      target.legacyExternalId = u.externalUserId;
      target.legacyImportedAt = nowIso;
      target.streakDays = Math.max(target.streakDays || 1, u.streakDays);
      target.isPro = Boolean(target.isPro || u.isPro);
      target.basePower = u.basePower;
      target.chPoints = existed ? Math.max(target.chPoints || 0, u.chPoints) : u.chPoints;
      target.lastActiveAt = nowIso;
    }
  });

  const summary = {
    ok: true,
    type: 'users',
    dryRun: Boolean(dryRun),
    sourceLabel,
    maxChPerUser: Number(maxChPerUser) || 5000,
    maxPowerPerUser: Number(maxPowerPerUser) || 25000,
    totalRows: inputRows.length,
    createdCount,
    updatedCount,
    skippedInvalidCount,
    clampedChUsers,
    totalImportedCh,
    totalImportedPower,
    sampleUsers,
    errors,
    ts: nowIso
  };

  if (!dryRun) {
    if (!Array.isArray(store.legacyImportLog)) store.legacyImportLog = [];
    store.legacyImportLog.unshift({
      type: 'users',
      sourceLabel,
      createdCount,
      updatedCount,
      skippedInvalidCount,
      clampedChUsers,
      totalImportedCh,
      totalImportedPower,
      ts: nowIso
    });
    store.legacyImportLog = store.legacyImportLog.slice(0, 50);

    appendAuditLog(store, {
      eventType: 'LEGACY_USERS_IMPORTED',
      actorId: 'admin_bridge',
      payload: {
        sourceLabel,
        createdCount,
        updatedCount,
        skippedInvalidCount,
        clampedChUsers,
        totalImportedCh
      }
    });
  }

  return summary;
}

/**
 * Bilemezsinki.com gecmis kupon aktarimi (idempotent; USD/KP uretmez).
 */
export function importLegacyCoupons(store, { rows = [], dryRun = false } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, reason: 'Aktarılacak kupon satırı bulunamadı.' };
  }

  let importedCount = 0;
  let duplicateCount = 0;
  let skippedInvalidCount = 0;
  const errors = [];
  const nowIso = new Date().toISOString();

  rows.forEach((row, idx) => {
    const rawCouponId = row?.id ?? row?.couponId ?? row?.coupon_id ?? '';
    const cleanId = String(rawCouponId).trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const rawExtUser = row?.externalUserId ?? row?.user_id ?? row?.userId ?? row?.uid ?? '';
    const extId = String(rawExtUser).trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId || !extId) {
      skippedInvalidCount += 1;
      if (errors.length < 20) errors.push(`Kupon satırı ${idx + 1}: Eksik id veya userId.`);
      return;
    }

    const eventKey = `legacy_cpn_${cleanId}`;
    if (store.processedEvents.has(eventKey)) {
      duplicateCount += 1;
      return;
    }

    importedCount += 1;
    if (!dryRun) {
      store.processedEvents.add(eventKey);
      const userId = `bs_${extId}`;
      ensureUser(store, userId, `Uye_${extId}`);
      if (!Array.isArray(store.userCoupons)) store.userCoupons = [];

      const totalOddsRaw = parseNum(row?.totalOdds ?? row?.total_odds ?? row?.odds, 1.5);
      const totalOdds = Number(Math.min(50, Math.max(1.05, totalOddsRaw)).toFixed(2));
      const selections = Array.isArray(row?.selections) ? row.selections : [];
      const rawStatus = String(row?.status || 'WON').trim().toUpperCase();
      const status = ['WON', 'LOST', 'SHIELDED', 'PENDING'].includes(rawStatus) ? rawStatus : 'WON';

      store.userCoupons.unshift({
        id: eventKey,
        eventId: eventKey,
        userId,
        status,
        totalOdds,
        selectionCount: Math.max(1, selections.length || Number(row?.selectionCount) || 1),
        selections,
        selectionKeys: selections.map(s => `${s.matchId || 'legacy'}:${s.pick || s.k || ''}`),
        shieldedByVideo: Boolean(row?.shieldedByVideo),
        gainedPower: Math.max(0, Math.round(parseNum(row?.gainedPower, 0))),
        gainedCh: 0,
        legacySource: 'bilemezsinki.com',
        settledAt: row?.settledAt || row?.createdAt || nowIso,
        ts: row?.createdAt || nowIso
      });
    }
  });

  if (!dryRun && importedCount > 0) {
    if (!Array.isArray(store.legacyImportLog)) store.legacyImportLog = [];
    store.legacyImportLog.unshift({
      type: 'coupons',
      importedCount,
      duplicateCount,
      skippedInvalidCount,
      ts: nowIso
    });
    store.legacyImportLog = store.legacyImportLog.slice(0, 50);

    appendAuditLog(store, {
      eventType: 'LEGACY_COUPONS_IMPORTED',
      actorId: 'admin_bridge',
      payload: { importedCount, duplicateCount, skippedInvalidCount }
    });
  }

  return {
    ok: true,
    type: 'coupons',
    dryRun: Boolean(dryRun),
    totalRows: rows.length,
    importedCount,
    duplicateCount,
    skippedInvalidCount,
    errors,
    ts: nowIso
  };
}

export function getBridgeStatus(store, { baseUrl = '' } = {}) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  const prefix = origin || '';
  let syncedUsersCount = 0;
  for (const user of store.users.values()) {
    if (user && user.ssoProvider === 'bilemezsinki') syncedUsersCount += 1;
  }
  const legacyCouponsCount = (store.userCoupons || []).filter(c => c.legacySource === 'bilemezsinki.com').length;

  return {
    ok: true,
    syncedUsersCount,
    legacyCouponsCount,
    recentImports: (store.legacyImportLog || []).slice(0, 10),
    endpoints: {
      ssoRedirectUrl: `${prefix}/sso/bilemezsinki`,
      ssoUrl: `${prefix}/api/auth/sso/bilemezsinki`,
      couponWebhookUrl: `${prefix}/api/webhook/coupon-settled`,
      offerwallGenericUrl: `${prefix}/api/postback/offerwall`,
      offerwallBitlabsUrl: `${prefix}/api/postback/bitlabs`,
      offerwallCpxUrl: `${prefix}/api/postback/cpx`,
      offerwallToroxUrl: `${prefix}/api/postback/torox`
    }
  };
}
