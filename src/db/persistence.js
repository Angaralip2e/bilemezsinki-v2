import fs from 'node:fs';
import path from 'node:path';

/**
 * Ortak JSON serilestirici / geri yukleyici.
 * Hem atomik JSON disk kaliciligi hem de PostgreSQL snapshot adaptoru ayni yapidan beslenir.
 */
export function serializeStoreState(store) {
  const sec = store.security || {};
  return {
    blockNumber: store.blockNumber,
    treasury: store.treasury,
    processedEvents: Array.from(store.processedEvents),
    auditChain: store.auditChain || [],
    amlFlags: store.amlFlags || [],
    deviceIndex: Array.from((store.deviceIndex || new Map()).entries()),
    users: Array.from(store.users.entries()),
    copyCoupons: store.copyCoupons || [],
    userCoupons: store.userCoupons || [],
    tournament: store.tournament || null,
    userFavorites: store.userFavorites || {},
    userAlarms: store.userAlarms || {},
    partnerWallets: store.partnerWallets || {},
    escrowHolds: store.escrowHolds || [],
    epinVault: store.epinVault || [],
    authCredentials: store.authCredentials || {},
    revokedTokens: Array.from(store.revokedTokens instanceof Set ? store.revokedTokens : []),
    security: {
      ipUsers: sec.ipUsers || {},
      deviceUsers: sec.deviceUsers || {},
      blockedEvents: Array.isArray(sec.blockedEvents) ? sec.blockedEvents.slice(0, 100) : [],
      dailyInvites: sec.dailyInvites || {},
      usedAdNonces: Array.from(sec.usedAdNonces instanceof Set ? sec.usedAdNonces : [])
    },
    referrals: store.referrals || [],
    legacyImportLog: Array.isArray(store.legacyImportLog) ? store.legacyImportLog.slice(0, 50) : [],
    cpaClicks: Array.isArray(store.cpaClicks) ? store.cpaClicks.slice(0, 500) : [],
    sponsorCampaigns: store.sponsorCampaigns instanceof Map
      ? Array.from(store.sponsorCampaigns.entries()).map(([k, c]) => [k, { ...c, uniqueUsers: Array.from(c.uniqueUsers || []) }])
      : [],
    ledgers: store.ledgers
  };
}

export function hydrateStoreState(store, raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (typeof raw.blockNumber === 'number') store.blockNumber = raw.blockNumber;
  if (raw.treasury) {
    store.treasury = {
      chRewardFundUsd: 0,
      shopPayoutSpentUsd: 0,
      partnerCommittedUsd: 0,
      ...store.treasury,
      ...raw.treasury
    };
  }
  if (Array.isArray(raw.processedEvents)) store.processedEvents = new Set(raw.processedEvents);
  if (Array.isArray(raw.auditChain)) store.auditChain = raw.auditChain;
  if (Array.isArray(raw.amlFlags)) store.amlFlags = raw.amlFlags;
  if (Array.isArray(raw.deviceIndex)) store.deviceIndex = new Map(raw.deviceIndex);
  if (Array.isArray(raw.users)) store.users = new Map(raw.users);
  if (Array.isArray(raw.copyCoupons)) store.copyCoupons = raw.copyCoupons;
  if (Array.isArray(raw.userCoupons)) store.userCoupons = raw.userCoupons;
  if (raw.tournament) store.tournament = raw.tournament;
  if (raw.userFavorites) store.userFavorites = raw.userFavorites;
  if (raw.userAlarms) store.userAlarms = raw.userAlarms;
  if (raw.partnerWallets) store.partnerWallets = raw.partnerWallets;
  if (Array.isArray(raw.escrowHolds)) store.escrowHolds = raw.escrowHolds;
  if (Array.isArray(raw.epinVault)) store.epinVault = raw.epinVault;
  if (raw.authCredentials && typeof raw.authCredentials === 'object') store.authCredentials = raw.authCredentials;
  if (Array.isArray(raw.revokedTokens)) store.revokedTokens = new Set(raw.revokedTokens);
  if (raw.security && typeof raw.security === 'object') {
    store.security = {
      ipUsers: raw.security.ipUsers || {},
      deviceUsers: raw.security.deviceUsers || {},
      blockedEvents: Array.isArray(raw.security.blockedEvents) ? raw.security.blockedEvents : [],
      rateBuckets: new Map(),
      dailyInvites: raw.security.dailyInvites || {},
      usedAdNonces: new Set(Array.isArray(raw.security.usedAdNonces) ? raw.security.usedAdNonces : [])
    };
  }
  if (Array.isArray(raw.referrals)) store.referrals = raw.referrals;
  if (Array.isArray(raw.legacyImportLog)) store.legacyImportLog = raw.legacyImportLog;
  if (Array.isArray(raw.cpaClicks)) store.cpaClicks = raw.cpaClicks;
  if (Array.isArray(raw.sponsorCampaigns)) {
    store.sponsorCampaigns = new Map(
      raw.sponsorCampaigns.map(([k, c]) => [
        k,
        { ...c, uniqueUsers: new Set(Array.isArray(c?.uniqueUsers) ? c.uniqueUsers : []) }
      ])
    );
  }
  if (raw.ledgers) store.ledgers = { ...store.ledgers, ...raw.ledgers };
  return true;
}

export function saveStoreSnapshot(store, filePath) {
  if (!filePath) return;
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const serializable = serializeStoreState(store);
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(serializable, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadStoreSnapshot(store, filePath) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return hydrateStoreState(store, raw);
  } catch {
    return false;
  }
}
