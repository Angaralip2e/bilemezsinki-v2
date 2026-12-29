import { ensureUser, getActivityMultiplier } from '../db/store.js';
import { evaluateProPredictorEligibility } from '../addonEngine.js';
import { getGlobalRanking } from './revenueAndBlockService.js';

const KP_PER_USD = 100;

/**
 * Kullanıcının oynadığı ücretsiz kuponu profil geçmişine kaydeder (max 100 kayıt).
 */
export function recordUserCoupon(store, payload = {}) {
  if (!Array.isArray(store.userCoupons)) store.userCoupons = [];

  const nowIso = new Date().toISOString();
  const status = payload.status === 'WON' || payload.status === 'SHIELDED' ? payload.status : 'LOST';
  const totalOdds = Number((Number(payload.totalOdds) || 1).toFixed(2));
  const rawSelections = Array.isArray(payload.selections) ? payload.selections : [];

  const sanitizedSelections = rawSelections
    .filter(s => s && typeof s === 'object')
    .slice(0, 12)
    .map(s => ({
      matchId: String(s.matchId || '').slice(0, 40),
      title: String(s.title || 'Maç Seçimi').replace(/[<>]/g, '').trim().slice(0, 90),
      pick: String(s.pick || s.k || '-').replace(/[<>]/g, '').trim().slice(0, 30),
      odds: Number((Number(s.odds ?? s.o) || 1).toFixed(2))
    }));

  const selectionCount = sanitizedSelections.length || Math.max(1, Number(payload.selectionCount) || 1);
  const selections = sanitizedSelections.length
    ? sanitizedSelections
    : [{ matchId: '', title: `${selectionCount} Maçlık Kombo Kupon`, pick: `${totalOdds.toFixed(2)}x`, odds: totalOdds }];

  const id = `cpn_${Date.now()}_${store.userCoupons.length + 1}`;
  const selectionKeys = sanitizedSelections.length
    ? sanitizedSelections.map(s => `${s.matchId}:${s.pick}`)
    : [String(payload.eventId || id)];

  const gainedPower = Number(payload.gainedPower) || 0;
  const gainedCh = payload.gainedCh != null
    ? Number(payload.gainedCh)
    : (status === 'WON' ? Math.round((Number(payload.totalOdds) || 1) * 40) : 0);

  const record = {
    id,
    eventId: String(payload.eventId || id),
    userId: String(payload.userId || 'u_demo'),
    status,
    totalOdds,
    selectionCount,
    selections,
    selectionKeys,
    shieldedByVideo: Boolean(payload.shieldedByVideo),
    gainedPower,
    gainedCh,
    settledAt: payload.settledAt || nowIso,
    ts: payload.ts || nowIso
  };

  store.userCoupons.unshift(record);
  if (store.userCoupons.length > 100) {
    store.userCoupons = store.userCoupons.slice(0, 100);
  }
  return record;
}

/**
 * Kullanıcı adını güvenli şekilde günceller.
 */
export function updateUserProfile(store, { userId = 'u_demo', username } = {}) {
  const clean = String(username || '').replace(/[<>]/g, '').trim();
  if (clean.length < 2 || clean.length > 28) {
    return { ok: false, reason: 'Kullanıcı adı 2 ile 28 karakter arasında olmalıdır.' };
  }
  const user = ensureUser(store, userId);
  user.username = clean;
  return { ok: true, userId, username: user.username };
}

/**
 * Profilim, Kuponlarım, PRO Tahminci yolculuğu ve 6 dinamik başarım rozeti özeti.
 */
export function getUserProfile(store, userId = 'u_demo') {
  const user = ensureUser(store, userId);
  const ranking = getGlobalRanking(store);
  const myRankRow = ranking.ranked.find(r => r.userId === userId) || null;
  const rank = myRankRow?.rank || ranking.ranked.length;

  const userCoupons = (store.userCoupons || []).filter(c => c.userId === userId);
  const won = userCoupons.filter(c => c.status === 'WON').length;
  const shielded = userCoupons.filter(c => c.status === 'SHIELDED').length;
  const lost = userCoupons.filter(c => c.status === 'LOST').length;
  const decided = won + lost;
  const hitRatePct = decided > 0 ? Number(((won / decided) * 100).toFixed(1)) : 0;
  const totalPowerFromCoupons = userCoupons.reduce((sum, c) => sum + (Number(c.gainedPower) || 0), 0);

  const couponStats = {
    total: userCoupons.length,
    won,
    shielded,
    lost,
    hitRatePct,
    totalPowerFromCoupons
  };

  const powerLedger = store.ledgers?.power || [];
  const cryptoEntries = powerLedger.filter(
    e => e.userId === userId && typeof e.reason === 'string' && e.reason.startsWith('crypto_round_')
  );
  const cryptoStats = {
    total: cryptoEntries.length,
    won: cryptoEntries.filter(e => e.reason.endsWith('_WON')).length
  };

  const proProgress = evaluateProPredictorEligibility(userCoupons);

  const badges = [
    {
      id: 'first_coupon',
      title: 'İlk Kupon',
      desc: 'En az 1 ücretsiz kupon onayla',
      icon: 'ticket',
      current: Math.min(1, couponStats.total),
      target: 1,
      unlocked: couponStats.total >= 1,
      rewardText: '+20 GP'
    },
    {
      id: 'crypto_oracle',
      title: 'Kripto Kâhini',
      desc: '3 adet 15 dk kripto tahminine katıl',
      icon: 'zap',
      current: Math.min(3, cryptoStats.total),
      target: 3,
      unlocked: cryptoStats.total >= 3,
      rewardText: '+50 GP'
    },
    {
      id: 'streak_7',
      title: '7 Günlük Seri',
      desc: 'Giriş serisini 7/7 tamamla',
      icon: 'flame',
      current: Math.min(7, user.streakDays || 0),
      target: 7,
      unlocked: (user.streakDays || 0) >= 7,
      rewardText: '+%20 Güç'
    },
    {
      id: 'shield_master',
      title: 'Kalkan Ustası',
      desc: 'Kupon Kalkanı ile en az 1 kupon koru',
      icon: 'shield',
      current: Math.min(1, couponStats.shielded),
      target: 1,
      unlocked: couponStats.shielded >= 1,
      rewardText: 'Koruma Rozeti'
    },
    {
      id: 'community_inviter',
      title: 'Topluluk Davetçisi',
      desc: '3 aktif arkadaş davet et',
      icon: 'users',
      current: Math.min(3, user.referrals || 0),
      target: 3,
      unlocked: (user.referrals || 0) >= 3,
      rewardText: '%3–%7 Partner Payı'
    },
    {
      id: 'pro_candidate',
      title: 'PRO Tahminci',
      desc: '90 günde 20 kupon · %65 isabet · 7 gün',
      icon: 'award',
      current: Math.min(20, proProgress.validCount),
      target: 20,
      unlocked: proProgress.eligible,
      rewardText: '+%20 PRO Gücü'
    }
  ];

  const unlockedBadgeCount = badges.filter(b => b.unlocked).length;

  return {
    ok: true,
    profile: {
      userId,
      username: user.username,
      isPro: Boolean(user.isPro),
      rank,
      sharePct: Number((myRankRow?.sharePct || 0).toFixed(2)),
      effectivePower: myRankRow?.effectivePower || 0,
      basePower: user.basePower || 0,
      overclockPct: user.overclockPct || 0,
      chPoints: user.chPoints || 0,
      kpPoints: Math.round((user.usdtAvailable || 0) * KP_PER_USD),
      streakDays: user.streakDays || 0,
      referrals: user.referrals || 0,
      kycStatus: user.kycStatus || 'UNVERIFIED',
      activityMultiplier: getActivityMultiplier(user),
      referralCode: `BS-${String(userId).toUpperCase()}`,
      couponStats,
      cryptoStats,
      proProgress,
      badges,
      unlockedBadgeCount,
      totalBadgeCount: badges.length,
      ownedCosmetics: Array.isArray(user.ownedCosmetics) ? [...user.ownedCosmetics] : [],
      equippedCosmetics: user.equippedCosmetics || { frame: null, nameColor: null, title: null },
      signalUnlockedUntil: user.signalUnlockedUntil || 0,
      coupons: userCoupons.slice(0, 30)
    }
  };
}
