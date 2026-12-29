import {
  HIGH_MARGIN_SPLITS,
  MIN_WITHDRAWAL_USD,
  addUsdtLedger,
  ensureUser,
  getUserEffectivePower
} from '../db/store.js';

/**
 * Dis gelir kaydi (Offerwall, Odullu Video, B2B Sponsor, VIP PRO).
 * Idempotent: Ayni eventId ikinci kez islenmez.
 * Kasa Kilidi: Kasa once kendi net karini (%60-%65), %10 rezervi ve %7.5 CH/Partner fonunu ayirir; kalan KP havuzuna gider.
 */
export function recordExternalRevenue(store, {
  eventId,
  channel,
  grossUsd,
  userId = null,
  directOfferwallBonus = false,
  holdDirectBonus = false,
  note = ''
}) {
  if (!eventId) throw new Error('eventId zorunludur.');
  if (store.processedEvents.has(eventId)) {
    return { duplicate: true, eventId };
  }

  const split = HIGH_MARGIN_SPLITS[channel];
  if (!split) throw new Error(`Desteklenmeyen gelir kanali: ${channel}`);

  const gross = Number(grossUsd);
  if (!Number.isFinite(gross) || gross <= 0) {
    throw new Error('grossUsd pozitif olmalidir.');
  }

  store.processedEvents.add(eventId);

  const kpBudget = Number((gross * split.kpPool).toFixed(6));
  const chFundPart = Number((gross * split.chFund).toFixed(6));
  const reservePart = Number((gross * split.reserve).toFixed(6));
  const houseProfitPart = Number((gross - kpBudget - chFundPart - reservePart).toFixed(6));

  let directUserPart = 0;
  let globalPoolPart = kpBudget;

  // Offerwall gorevlerinde KP havuzunun %60'i direkt gorevi yapana (%13.5 brut), %40'i tek kuresel blok havuzuna (%9.0 brut) gider
  if (channel === 'offerwall' && directOfferwallBonus && userId) {
    directUserPart = Number((kpBudget * 0.60).toFixed(6));
    globalPoolPart = Number((kpBudget - directUserPart).toFixed(6));
    if (!holdDirectBonus) {
      addUsdtLedger(store, {
        userId,
        deltaAvailable: directUserPart,
        reason: `offerwall_direct:${note || eventId}`,
        refId: eventId
      });
    }
  }

  store.treasury.grossRevenueUsd = Number((store.treasury.grossRevenueUsd + gross).toFixed(6));
  store.treasury.pendingPoolUsd = Number((store.treasury.pendingPoolUsd + globalPoolPart).toFixed(6));
  store.treasury.chRewardFundUsd = Number(((store.treasury.chRewardFundUsd || 0) + chFundPart).toFixed(6));
  store.treasury.reserveUsd = Number((store.treasury.reserveUsd + reservePart).toFixed(6));
  store.treasury.houseNetProfitUsd = Number((store.treasury.houseNetProfitUsd + houseProfitPart).toFixed(6));

  const record = {
    eventId,
    ts: new Date().toISOString(),
    channel,
    grossUsd: gross,
    directUserPart,
    globalPoolPart,
    chFundPart,
    reservePart,
    houseProfitPart,
    note
  };
  store.ledgers.revenue.push(record);

  return { duplicate: false, record, treasury: getTreasurySummary(store) };
}

/**
 * Ligsiz Tek Kuresel Siralama
 */
export function getGlobalRanking(store) {
  const list = Array.from(store.users.values()).map(u => ({
    userId: u.id,
    username: u.username,
    isPro: u.isPro,
    streakDays: u.streakDays,
    basePower: u.basePower,
    overclockPct: u.overclockPct,
    effectivePower: getUserEffectivePower(u),
    usdtAvailable: u.usdtAvailable,
    chPoints: u.chPoints,
    equippedCosmetics: u.equippedCosmetics || { frame: null, nameColor: null, title: null }
  }));

  list.sort((a, b) => b.effectivePower - a.effectivePower);
  const totalNetworkPower = list.reduce((sum, u) => sum + u.effectivePower, 0);

  return {
    totalNetworkPower,
    ranked: list.map((u, idx) => ({
      ...u,
      rank: idx + 1,
      sharePct: totalNetworkPower > 0 ? (u.effectivePower / totalNetworkPower) * 100 : 0
    }))
  };
}

/**
 * Tek Kuresel Blok Dagitimi (Solvency-Locked)
 * Yalnizca treasury.pendingPoolUsd icindeki onaylanmis tutari dagitir; kasa asla eksiye dusmez.
 */
export function distributeGlobalBlock(store, { blockId = null, maxRatioOfPending = 1.0 } = {}) {
  const nextBlockNum = store.blockNumber + 1;
  const key = blockId || `block_${nextBlockNum}`;
  if (store.processedEvents.has(key)) {
    return { duplicate: true, blockId: key };
  }

  const availablePool = store.treasury.pendingPoolUsd;
  if (availablePool <= 0) {
    return { ok: false, reason: 'Dağıtılacak onaylı blok havuzu yok (kasa koruması aktif).' };
  }

  const ranking = getGlobalRanking(store);
  if (ranking.totalNetworkPower <= 0) {
    return { ok: false, reason: 'Aktif güç puanı olan kullanıcı yok.' };
  }

  const distributeUsd = Number((availablePool * Math.min(1, Math.max(0.05, maxRatioOfPending))).toFixed(6));
  store.processedEvents.add(key);
  store.blockNumber = nextBlockNum;

  const payouts = [];
  let actuallyDistributed = 0;

  for (const row of ranking.ranked) {
    const shareRatio = row.effectivePower / ranking.totalNetworkPower;
    const rewardUsd = Number((distributeUsd * shareRatio).toFixed(6));
    if (rewardUsd > 0) {
      addUsdtLedger(store, {
        userId: row.userId,
        deltaAvailable: rewardUsd,
        reason: `global_block_${nextBlockNum}`,
        refId: key
      });
      actuallyDistributed = Number((actuallyDistributed + rewardUsd).toFixed(6));
      payouts.push({
        userId: row.userId,
        username: row.username,
        rank: row.rank,
        sharePct: Number(row.sharePct.toFixed(2)),
        rewardUsd
      });
    }
  }

  store.treasury.pendingPoolUsd = Number(Math.max(0, store.treasury.pendingPoolUsd - actuallyDistributed).toFixed(6));
  store.treasury.distributedPoolUsd = Number((store.treasury.distributedPoolUsd + actuallyDistributed).toFixed(6));

  const blockRecord = {
    blockNumber: nextBlockNum,
    blockId: key,
    ts: new Date().toISOString(),
    distributedUsd: actuallyDistributed,
    totalNetworkPower: ranking.totalNetworkPower,
    recipientCount: payouts.length,
    payouts
  };
  store.ledgers.blocks.unshift(blockRecord);
  store.ledgers.blocks = store.ledgers.blocks.slice(0, 30);

  return { ok: true, block: blockRecord, treasury: getTreasurySummary(store) };
}

/**
 * Lisansli Payout / Dijital Odul Cikisi (Sirbistan uyumlu)
 */
export function requestLicensedPayout(store, {
  userId,
  amountUsd,
  provider = 'Licensed-L2-Payout',
  destination
}) {
  const user = ensureUser(store, userId);
  const amt = Number(amountUsd);

  if (!destination || String(destination).trim().length < 6) {
    return { ok: false, reason: 'Geçerli bir ödül/cüzdan hedefi girilmelidir.' };
  }
  if (!Number.isFinite(amt) || amt < MIN_WITHDRAWAL_USD) {
    return { ok: false, reason: `Minimum çekim eşiği $${MIN_WITHDRAWAL_USD.toFixed(2)} USDT.` };
  }
  if (amt > user.usdtAvailable) {
    return { ok: false, reason: 'Yetersiz çekilebilir USDT bakiyesi.' };
  }

  const withdrawalId = `wd_${store.ledgers.withdrawals.length + 1}`;
  addUsdtLedger(store, {
    userId,
    deltaAvailable: -amt,
    reason: `payout_request:${provider}`,
    refId: withdrawalId
  });

  const wd = {
    withdrawalId,
    ts: new Date().toISOString(),
    userId,
    amountUsd: Number(amt.toFixed(4)),
    provider,
    destination: String(destination).trim(),
    status: 'QUEUED_FOR_LICENSED_PROVIDER'
  };
  store.ledgers.withdrawals.unshift(wd);

  return { ok: true, withdrawal: wd, remainingAvailableUsd: user.usdtAvailable };
}

export function getTreasurySummary(store) {
  const t = store.treasury;
  const houseMarginPct = t.grossRevenueUsd > 0
    ? Number(((t.houseNetProfitUsd / t.grossRevenueUsd) * 100).toFixed(2))
    : 0;
  const totalCommittedToPlayers = Number((
    t.pendingPoolUsd +
    t.distributedPoolUsd +
    (t.chRewardFundUsd || 0) +
    (t.shopPayoutSpentUsd || 0) +
    (t.partnerCommittedUsd || 0)
  ).toFixed(6));

  return {
    ...t,
    houseMarginPct,
    totalCommittedToPlayers,
    isSolvent: t.houseNetProfitUsd >= 0 && t.pendingPoolUsd >= 0 && (t.chRewardFundUsd || 0) >= 0 && totalCommittedToPlayers <= t.grossRevenueUsd + 1e-6
  };
}
