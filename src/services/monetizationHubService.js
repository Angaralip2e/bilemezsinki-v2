import { ensureUser } from '../db/store.js';
import { getUserQuotaStatus } from './quotaGuardService.js';
import { appendAuditLog } from './auditAndComplianceService.js';

function getTodayKeyTr(nowMs = Date.now()) {
  const trDate = new Date(nowMs + 3 * 60 * 60 * 1000);
  return trDate.toISOString().slice(0, 10);
}

/**
 * Kullaniciya Ozel Kazanc Merkezi & Gelir Kanallari Motoru
 * - Sitenin her yerindeki gelir kanallarini (Video, Cark, Offerwall, Anket, 2x Turbo, Kalkan, PRO Kopya, B2B Sponsor) tek merkezde baglar.
 * - Gunluk 4 adimli Gorev Kutusu (Daily Quest): Kullaniciyi tum gelir kanallarina dogal olarak yonlendirir.
 */
export function getMonetizationOverview(store, userId, { isAdmin = false, nowMs = Date.now() } = {}) {
  const user = ensureUser(store, userId);
  const quota = getUserQuotaStatus(store, userId, nowMs);
  const today = getTodayKeyTr(nowMs);

  if (!store.dailyBonusClaims) store.dailyBonusClaims = new Set();
  const claimKey = `${userId}:${today}`;
  const dailyBonusClaimed = store.dailyBonusClaims.has(claimKey);

  // Kullanicinin bugunku hareketlerini gercek defterden hesapla
  const todayPowerLogs = store.ledgers.power.filter(p => p.userId === userId && String(p.ts || '').startsWith(today));
  const didCrypto = todayPowerLogs.some(p => String(p.reason || '').includes('crypto_round'));
  const didCouponOrCopy = todayPowerLogs.some(p => String(p.reason || '').includes('coupon') || String(p.reason || '').includes('copy'));
  const didVideo = quota.video.used > 0;
  const didWheel = quota.wheel.used > 0;

  const dailyQuests = [
    { id: 'q_video', label: 'En az 1 Ödüllü Video izle', done: didVideo, channel: 'rewarded_video' },
    { id: 'q_wheel', label: 'Günlük Şans Çarkını çevir', done: didWheel, channel: 'rewarded_video' },
    { id: 'q_crypto', label: '15 Dk Kripto tahmini yap', done: didCrypto, channel: 'rewarded_video' },
    { id: 'q_coupon', label: 'Ücretsiz kupon oyna veya PRO kopyala', done: didCouponOrCopy, channel: 'rewarded_video' }
  ];
  const completedCount = dailyQuests.filter(q => q.done).length;

  const methods = [
    {
      id: 'rewarded_video',
      title: 'Ödüllü Video İzle',
      reward: '+15 CH & +10 GP',
      progress: `${quota.video.used} / ${quota.video.limit}`,
      channel: 'rewarded_video',
      houseMarginPct: 50,
      actionId: 'quickVideo'
    },
    {
      id: 'daily_wheel',
      title: 'Günlük Şans Çarkı (Video)',
      reward: '+15..50 CH / GP',
      progress: `${quota.wheel.used} / ${quota.wheel.limit}`,
      channel: 'rewarded_video',
      houseMarginPct: 50,
      actionId: 'quickWheel'
    },
    {
      id: 'offerwall',
      title: 'Oyun & Uygulama Görevleri',
      reward: '+150..450 KP',
      progress: 'Anında Onay',
      channel: 'offerwall',
      houseMarginPct: 50,
      actionId: 'tab-kazan'
    },
    {
      id: 'survey_wall',
      title: '3 Dakikalık Anketler',
      reward: '+60..120 KP',
      progress: 'Her Gün Yeni',
      channel: 'offerwall',
      houseMarginPct: 50,
      actionId: 'tab-kazan'
    },
    {
      id: 'brand_box',
      title: 'Sponsorlu Marka Kutusu & Derbi',
      reward: '+20 CH & +120 GP',
      progress: 'B2B Sponsor',
      channel: 'b2b_sponsor',
      houseMarginPct: 55,
      actionId: 'btnOpenGiftBox'
    },
    {
      id: 'turbo_shield_copy',
      title: '2x Turbo · Kupon Kalkanı · PRO Kopyala',
      reward: '2× Güç & İade Koruması',
      progress: 'Tahmin İçi Gelir',
      channel: 'rewarded_video',
      houseMarginPct: 50,
      actionId: 'tab-tahmin'
    }
  ];

  const response = {
    ok: true,
    userId: user.id,
    today,
    quota,
    dailyQuests,
    completedCount,
    totalQuests: dailyQuests.length,
    dailyBonusCh: 50,
    dailyBonusReady: completedCount === dailyQuests.length && !dailyBonusClaimed,
    dailyBonusClaimed,
    methods
  };

  if (isAdmin) {
    const channels = {
      rewarded_video: { label: 'Ödüllü Video (Video/Çark/Turbo/Kalkan)', grossUsd: 0, houseProfitUsd: 0, count: 0 },
      offerwall: { label: 'Offerwall & Anket Duvarı', grossUsd: 0, houseProfitUsd: 0, count: 0 },
      b2b_sponsor: { label: 'B2B Marka Sponsorluğu', grossUsd: 0, houseProfitUsd: 0, count: 0 }
    };
    for (const r of store.ledgers.revenue) {
      if (channels[r.channel]) {
        channels[r.channel].grossUsd = Number((channels[r.channel].grossUsd + r.grossUsd).toFixed(4));
        channels[r.channel].houseProfitUsd = Number((channels[r.channel].houseProfitUsd + r.houseProfitPart).toFixed(4));
        channels[r.channel].count += 1;
      }
    }
    response.adminChannelBreakdown = channels;
  }

  return response;
}

export function claimDailyQuestBonus(store, userId, nowMs = Date.now()) {
  const overview = getMonetizationOverview(store, userId, { isAdmin: false, nowMs });
  if (overview.dailyBonusClaimed) {
    return { ok: false, reason: 'Bugünkü +50 CH Günlük Görev Kutusu ödülünü zaten aldın.' };
  }
  if (!overview.dailyBonusReady) {
    return {
      ok: false,
      reason: `Ödül için 4 günlük görevi tamamla (${overview.completedCount}/${overview.totalQuests}).`
    };
  }

  const user = ensureUser(store, userId);
  user.chPoints += overview.dailyBonusCh;
  store.dailyBonusClaims.add(`${userId}:${overview.today}`);

  appendAuditLog(store, {
    eventType: 'DAILY_QUEST_BONUS_CLAIMED',
    actorId: userId,
    payload: { today: overview.today, gainedCh: overview.dailyBonusCh }
  });

  return {
    ok: true,
    userId,
    gainedCh: overview.dailyBonusCh,
    newChPoints: user.chPoints
  };
}
