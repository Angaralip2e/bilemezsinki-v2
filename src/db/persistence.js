import fs from 'node:fs';
import path from 'node:path';

/**
 * Sunucu yeniden basladiginda verilerin kaybolmamasi icin atomik JSON disk kaliciligi.
 * (Canli ortamda DATABASE_URL verildiginde PostgreSQL kullanilir.)
 */
export function saveStoreSnapshot(store, filePath) {
  if (!filePath) return;
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const serializable = {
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
    referrals: store.referrals || [],
    ledgers: store.ledgers
  };

  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(serializable, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadStoreSnapshot(store, filePath) {
  if (!filePath || !fs.existsSync(filePath)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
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
    if (Array.isArray(raw.referrals)) store.referrals = raw.referrals;
    if (raw.ledgers) store.ledgers = { ...store.ledgers, ...raw.ledgers };
    return true;
  } catch {
    return false;
  }
}
