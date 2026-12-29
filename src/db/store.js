import { createDefaultEpinVault } from '../services/epinVaultService.js';

/**
 * Kasa Hep Kazanir (Solvency-Locked) Dis Gelir Paylasim Oranlari
 * Sirbistan sifir gri alan kurali: Kullanicidan ucretli guc/odul satisi yok.
 * Yalnizca dis gelir kanallari (offerwall, rewarded_video, b2b_sponsor) blok havuzunu besler.
 */
export const CH_PER_USD = 1000; // 1.000 CH = $1.00 baz değer (E-Pin mağazası %25 kasa marjlı: 1.250 CH/$1)

export const HIGH_MARGIN_SPLITS = {
  offerwall:      { playerPool: 0.30, kpPool: 0.225, chFund: 0.075, reserve: 0.10, houseProfit: 0.60 },
  rewarded_video: { playerPool: 0.25, kpPool: 0.175, chFund: 0.075, reserve: 0.10, houseProfit: 0.65 },
  b2b_sponsor:    { playerPool: 0.25, kpPool: 0.175, chFund: 0.075, reserve: 0.10, houseProfit: 0.65 }
};

export const MIN_WITHDRAWAL_USD = 1.0;

/**
 * Tek Merkezli Atomik Defter (Double-Entry Ledger + Idempotency + 10Y Audit)
 */
export function createSystemStore() {
  const nowIso = new Date().toISOString();
  const store = {
    processedEvents: new Set(),
    blockNumber: 1000,
    auditChain: [],
    amlFlags: [],
    deviceIndex: new Map(),
    escrowHolds: [],
    epinVault: createDefaultEpinVault(nowIso),
    authCredentials: {},
    authSessions: new Map(),
    revokedTokens: new Set(),
    security: {
      ipUsers: {},
      deviceUsers: {},
      blockedEvents: [],
      rateBuckets: new Map(),
      dailyInvites: {},
      usedAdNonces: new Set()
    },
    treasury: {
      grossRevenueUsd: 0,
      pendingPoolUsd: 0,
      distributedPoolUsd: 0,
      chRewardFundUsd: 0,
      shopPayoutSpentUsd: 0,
      partnerCommittedUsd: 0,
      reserveUsd: 0,
      houseNetProfitUsd: 0
    },
    users: new Map(),
    rounds: new Map(),
    copyCoupons: [
      { id: 'cc_1', authorId: 'u_pro1', authorName: 'GoaldirMaster', title: 'Süper Lig + BTC 3\'lü Kombo', odds: 4.65, selections: 3, copies: 42 },
      { id: 'cc_2', authorId: 'u_pro2', authorName: 'BTC_Kahini', title: 'ETH + SOL Gece Kapanış Analizi', odds: 3.40, selections: 2, copies: 29 }
    ],
    userCoupons: [
      {
        id: 'cpn_seed_1',
        eventId: 'seed_cpn_1',
        userId: 'u_demo',
        status: 'WON',
        totalOdds: 3.26,
        selectionCount: 2,
        selections: [
          { matchId: 'm1', title: 'Galatasaray — Fenerbahçe', pick: 'KG Var', odds: 1.55 },
          { matchId: 'm2', title: 'Real Madrid — Bayern Münih', pick: 'MS 1', odds: 2.10 }
        ],
        selectionKeys: ['m1:KG Var', 'm2:MS 1'],
        shieldedByVideo: false,
        gainedPower: 465,
        gainedCh: 10,
        settledAt: new Date(Date.now() - 1 * 86400000).toISOString(),
        ts: new Date(Date.now() - 1 * 86400000).toISOString()
      },
      {
        id: 'cpn_seed_2',
        eventId: 'seed_cpn_2',
        userId: 'u_demo',
        status: 'SHIELDED',
        totalOdds: 4.16,
        selectionCount: 2,
        selections: [
          { matchId: 'm3', title: 'Fenerbahçe Beko — Real Madrid', pick: 'MS 1', odds: 1.85 },
          { matchId: 'm5', title: 'FUT Esports — Fnatic', pick: 'MS 1', odds: 2.25 }
        ],
        selectionKeys: ['m3:MS 1', 'm5:MS 1'],
        shieldedByVideo: true,
        gainedPower: 85,
        gainedCh: 0,
        settledAt: new Date(Date.now() - 2 * 86400000).toISOString(),
        ts: new Date(Date.now() - 2 * 86400000).toISOString()
      },
      {
        id: 'cpn_seed_3',
        eventId: 'seed_cpn_3',
        userId: 'u_demo',
        status: 'WON',
        totalOdds: 1.72,
        selectionCount: 1,
        selections: [
          { matchId: 'm4', title: 'VakıfBank — Eczacıbaşı', pick: 'MS 1', odds: 1.72 }
        ],
        selectionKeys: ['m4:MS 1'],
        shieldedByVideo: false,
        gainedPower: 224,
        gainedCh: 5,
        settledAt: new Date(Date.now() - 3 * 86400000).toISOString(),
        ts: new Date(Date.now() - 3 * 86400000).toISOString()
      },
      {
        id: 'cpn_seed_4',
        eventId: 'seed_cpn_4',
        userId: 'u_demo',
        status: 'LOST',
        totalOdds: 2.30,
        selectionCount: 1,
        selections: [
          { matchId: 'm6', title: 'Euro 56 TRY Üstünde Kapanır mı?', pick: 'EVET', odds: 2.30 }
        ],
        selectionKeys: ['m6:EVET'],
        shieldedByVideo: false,
        gainedPower: 15,
        gainedCh: 0,
        settledAt: new Date(Date.now() - 4 * 86400000).toISOString(),
        ts: new Date(Date.now() - 4 * 86400000).toISOString()
      }
    ],
    tournament: {
      id: 't_weekly_derby',
      title: 'Haftalık Büyük Derbi & Kripto Turnuvası',
      subtitle: 'Ücretsiz katıl, derbi tahminleriyle turnuva puanı (TP) topla, sponsorlu havuzdan CH & Sanal KP kazan.',
      entryFeeLabel: 'Ücretsiz (0 TL)',
      prizeSummary: '5.000 CH + 500 Sanal KP + Dijital Kodlar',
      sponsorSlotLabel: 'Markalı Turnuva Slotu · $300 / 6.000 Doğrulanmış Aksiyon',
      endsAt: new Date(Date.now() + (3 * 86400 + 14 * 3600 + 22 * 60) * 1000).toISOString(),
      derbies: [
        {
          id: 'derby_fb_gs',
          league: 'Süper Lig Derbisi',
          title: 'Galatasaray — Fenerbahçe',
          closesAt: new Date(Date.now() + (2 * 3600 + 15 * 60) * 1000).toISOString(),
          basePoints: 180,
          options: [
            { key: 'MS 1', odds: 2.05, votes: 46 },
            { key: 'X', odds: 3.60, votes: 22 },
            { key: 'MS 2', odds: 3.10, votes: 32 },
            { key: 'KG Var', odds: 1.55, votes: 54 }
          ]
        },
        {
          id: 'derby_ucl',
          league: 'Şampiyonlar Ligi Gecesi',
          title: 'Real Madrid — Bayern Münih',
          closesAt: new Date(Date.now() + (5 * 3600 + 40 * 60) * 1000).toISOString(),
          basePoints: 160,
          options: [
            { key: 'MS 1', odds: 2.10, votes: 51 },
            { key: '2.5 Üst', odds: 1.68, votes: 39 },
            { key: 'MS 2', odds: 2.95, votes: 20 }
          ]
        },
        {
          id: 'derby_btc_close',
          league: 'Kripto Özel Derbi',
          title: 'BTC Haftalık Kapanış $95.000 Üstü mü?',
          closesAt: new Date(Date.now() + (1 * 3600 + 5 * 60) * 1000).toISOString(),
          basePoints: 200,
          options: [
            { key: 'ÜSTÜ', odds: 2.15, votes: 64 },
            { key: 'ALTI', odds: 1.72, votes: 36 }
          ]
        }
      ],
      sponsorQuestion: {
        id: 'sq_derby_first_goal',
        prompt: 'Haftanın Derbisinde İlk Gol Hangi Yarıda Gelir?',
        options: ['İlk Yarı', 'İkinci Yarı', 'Gol Olmaz'],
        rewardTp: 100,
        rewardCh: 8,
        cpvaUsd: 0.05
      },
      participants: [
        { userId: 'u_pro1', username: 'GoaldirMaster', points: 640, picksCount: 3, invitesCount: 2, joinedAt: nowIso },
        { userId: 'u_pro2', username: 'BTC_Kahini', points: 520, picksCount: 2, invitesCount: 1, joinedAt: nowIso },
        { userId: 'u_r3', username: 'AnatolianBets', points: 360, picksCount: 2, invitesCount: 0, joinedAt: nowIso },
        { userId: 'u_derby4', username: 'DerbiAvcisi', points: 240, picksCount: 1, invitesCount: 1, joinedAt: nowIso }
      ],
      userPicks: {},
      sponsorClaims: {}
    },
    userFavorites: { u_demo: ['m1'] },
    userAlarms: { u_demo: ['m1'] },
    partnerWallets: {
      u_demo: { pendingCh: 18, totalClaimedCh: 45, activeInvitedActions: 14, lastUpdatedAt: nowIso }
    },
    legacyImportLog: [],
    cpaClicks: [],
    sponsorCampaigns: new Map(),
    ledgers: {
      revenue: [],
      power: [],
      usdt: [],
      blocks: [],
      withdrawals: []
    }
  };

  const seedUsers = [
    { id: 'u_pro1', username: 'GoaldirMaster', isPro: true, streakDays: 9, basePower: 3400, overclockPct: 20, chPoints: 2400, usdtAvailable: 3.20, usdtPending: 0.40, kycStatus: 'VERIFIED', lastActiveAt: nowIso },
    { id: 'u_pro2', username: 'BTC_Kahini', isPro: true, streakDays: 7, basePower: 2550, overclockPct: 15, chPoints: 1800, usdtAvailable: 2.10, usdtPending: 0.25, kycStatus: 'VERIFIED', lastActiveAt: nowIso },
    { id: 'u_r3',   username: 'AnatolianBets', isPro: false, streakDays: 4, basePower: 1650, overclockPct: 10, chPoints: 950, usdtAvailable: 1.40, usdtPending: 0.15, kycStatus: 'UNVERIFIED', lastActiveAt: nowIso },
    { id: 'u_demo', username: 'Sen (Oyuncu)', isPro: true, streakDays: 5, basePower: 920, overclockPct: 15, chPoints: 1400, usdtAvailable: 0.65, usdtPending: 0.20, kycStatus: 'UNVERIFIED', lastActiveAt: nowIso }
  ];

  for (const u of seedUsers) {
    store.users.set(u.id, {
      ...u,
      shields: 1,
      turboCharges: 1,
      referrals: 2,
      ownedCosmetics: [],
      equippedCosmetics: { frame: null, nameColor: null, title: null },
      signalUnlockedUntil: 0
    });
  }

  return store;
}

export function ensureUser(store, userId, username = 'Oyuncu') {
  if (!store.users.has(userId)) {
    store.users.set(userId, {
      id: userId,
      username,
      isPro: false,
      streakDays: 1,
      basePower: 100,
      overclockPct: 0,
      chPoints: 25,
      usdtAvailable: 0,
      usdtPending: 0,
      kycStatus: 'UNVERIFIED',
      lastActiveAt: new Date().toISOString(),
      shields: 0,
      turboCharges: 0,
      referrals: 0,
      ownedCosmetics: [],
      equippedCosmetics: { frame: null, nameColor: null, title: null },
      signalUnlockedUntil: 0
    });
  }
  return store.users.get(userId);
}

/**
 * Haftalik Aktiflik Sonumlemesi (Anti-Pasif Korumasi):
 * <= 48 saat: 1.0 | 2-7 gun: 0.5 | > 7 gun pasif: 0.0
 */
export function getActivityMultiplier(user, nowMs = Date.now()) {
  if (!user.lastActiveAt) return 1.0;
  const elapsedHours = (nowMs - new Date(user.lastActiveAt).getTime()) / (1000 * 60 * 60);
  if (elapsedHours <= 48) return 1.0;
  if (elapsedHours <= 168) return 0.5;
  return 0.0;
}

export function getUserEffectivePower(user, nowMs = Date.now()) {
  const proBonus = user.isPro ? 20 : 0;
  const streakBonus = Math.min(20, (user.streakDays || 0) * 2);
  const oc = Math.min(50, Math.max(0, user.overclockPct || 0));
  const activityMult = getActivityMultiplier(user, nowMs);
  return Math.round((user.basePower || 0) * (1 + (proBonus + streakBonus + oc) / 100) * activityMult);
}

export function addPowerLedger(store, { userId, delta, reason, refId = null }) {
  const user = ensureUser(store, userId);
  user.basePower = Math.max(0, user.basePower + delta);
  const entry = {
    id: `pwr_${store.ledgers.power.length + 1}`,
    ts: new Date().toISOString(),
    userId,
    delta,
    newBasePower: user.basePower,
    reason,
    refId
  };
  store.ledgers.power.push(entry);
  return entry;
}

export function addUsdtLedger(store, { userId, deltaAvailable = 0, deltaPending = 0, reason, refId = null }) {
  const user = ensureUser(store, userId);
  user.usdtAvailable = Number(Math.max(0, user.usdtAvailable + deltaAvailable).toFixed(6));
  user.usdtPending = Number(Math.max(0, user.usdtPending + deltaPending).toFixed(6));
  const entry = {
    id: `usdt_${store.ledgers.usdt.length + 1}`,
    ts: new Date().toISOString(),
    userId,
    deltaAvailable,
    deltaPending,
    balanceAvailable: user.usdtAvailable,
    balancePending: user.usdtPending,
    reason,
    refId
  };
  store.ledgers.usdt.push(entry);
  return entry;
}
