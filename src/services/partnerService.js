import { ensureUser, HIGH_MARGIN_SPLITS } from '../db/store.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';
import { appendAuditLog } from './auditAndComplianceService.js';

export function resolvePartnerTier(referralsCount = 0) {
  const n = Math.max(0, Number(referralsCount) || 0);
  if (n >= 20) {
    return { code: 'GOLD', name: 'Altın Partner', sharePct: 25, nextTierName: null, nextTarget: 20 };
  }
  if (n >= 5) {
    return { code: 'SILVER', name: 'Gümüş Partner', sharePct: 20, nextTierName: 'Altın Partner (%25)', nextTarget: 20 };
  }
  return { code: 'BRONZE', name: 'Bronz Partner', sharePct: 15, nextTierName: 'Gümüş Partner (%20)', nextTarget: 5 };
}

function ensurePartnerWallet(store, userId) {
  if (!store.partnerWallets || typeof store.partnerWallets !== 'object') {
    store.partnerWallets = {};
  }
  if (!store.partnerWallets[userId]) {
    store.partnerWallets[userId] = {
      pendingCh: 0,
      totalClaimedCh: 0,
      activeInvitedActions: 0,
      lastUpdatedAt: new Date().toISOString()
    };
  }
  return store.partnerWallets[userId];
}

export function getPartnerOverview(store, userId = 'u_demo') {
  const user = ensureUser(store, userId);
  const wallet = ensurePartnerWallet(store, userId);
  const referralsCount = user.referrals || 0;
  const tier = resolvePartnerTier(referralsCount);

  return {
    ok: true,
    partner: {
      userId,
      referralCode: `BS-${String(userId).toUpperCase()}`,
      referralsCount,
      tier,
      pendingCh: wallet.pendingCh,
      totalClaimedCh: wallet.totalClaimedCh,
      activeInvitedActions: wallet.activeInvitedActions,
      lastUpdatedAt: wallet.lastUpdatedAt
    }
  };
}

/**
 * Davet edilen üyelerin ödüllü video/görev aksiyonlarından dış gelir + partner komisyonu üretir.
 */
export function recordPartnerReferralActivity(store, {
  eventId,
  partnerId = 'u_demo',
  actionCount = 5
} = {}) {
  const count = Math.max(1, Math.min(50, Math.floor(Number(actionCount) || 5)));
  const grossUsd = Number((count * 0.025).toFixed(4));

  const rev = recordExternalRevenue(store, {
    eventId: eventId || `pact_${partnerId}_${Date.now()}_${Math.random()}`,
    channel: 'rewarded_video',
    grossUsd,
    userId: partnerId,
    note: `partner_network_${count}_actions`
  });

  const user = ensureUser(store, partnerId);
  const wallet = ensurePartnerWallet(store, partnerId);
  const tier = resolvePartnerTier(user.referrals || 0);
  const addedPendingCh = Math.max(3, Math.round(grossUsd * 100 * (tier.sharePct / 100)));

  wallet.pendingCh += addedPendingCh;
  wallet.activeInvitedActions += count;
  wallet.lastUpdatedAt = new Date().toISOString();

  return {
    ok: true,
    actionCount: count,
    grossUsd,
    addedPendingCh,
    revenueTriggered: rev,
    partner: getPartnerOverview(store, partnerId).partner
  };
}

/**
 * Bekleyen partner komisyonunu kullanıcının CH bakiyesine aktarır.
 */
export function claimPartnerCommission(store, { userId = 'u_demo' } = {}) {
  const wallet = ensurePartnerWallet(store, userId);
  if (wallet.pendingCh <= 0) {
    return { ok: false, reason: 'Çekilecek bekleyen partner komisyonu bulunmuyor.' };
  }

  const claimedCh = wallet.pendingCh;
  const user = ensureUser(store, userId);
  user.chPoints += claimedCh;
  wallet.totalClaimedCh += claimedCh;
  wallet.pendingCh = 0;
  wallet.lastUpdatedAt = new Date().toISOString();

  appendAuditLog(store, {
    eventType: 'PARTNER_COMMISSION_CLAIMED',
    actorId: userId,
    payload: { claimedCh, newChPoints: user.chPoints }
  });

  return {
    ok: true,
    claimedCh,
    newChPoints: user.chPoints,
    partner: getPartnerOverview(store, userId).partner
  };
}

/**
 * Site sahibi için HIGH_MARGIN_SPLITS (>=%50 net marj) uyumlu aylık/yıllık kâr projeksiyonu.
 */
export function calculateOwnerProjection({
  dau = 1000,
  videosPerUserPerDay = 4,
  monthlySponsorCampaigns = 2
} = {}) {
  const safeDau = Math.max(10, Math.min(250000, Number(dau) || 1000));
  const safeVideos = Math.max(0, Math.min(15, Number(videosPerUserPerDay) ?? 4));
  const safeSponsors = Math.max(0, Math.min(100, Number(monthlySponsorCampaigns) ?? 2));

  // Muhafazakâr gerçekçi birim ekonomi (30 gün)
  const videoGross = safeDau * safeVideos * 0.015 * 30;
  const offerwallGross = safeDau * 0.15 * 4 * 0.80;
  const sponsorGross = safeSponsors * 300;

  const vSplit = HIGH_MARGIN_SPLITS.rewarded_video;
  const oSplit = HIGH_MARGIN_SPLITS.offerwall;
  const sSplit = HIGH_MARGIN_SPLITS.b2b_sponsor;

  const monthlyGrossUsd = Number((videoGross + offerwallGross + sponsorGross).toFixed(2));
  const monthlyPlayerPoolUsd = Number((videoGross * vSplit.playerPool + offerwallGross * oSplit.playerPool + sponsorGross * sSplit.playerPool).toFixed(2));
  const monthlyReserveUsd = Number((videoGross * vSplit.reserve + offerwallGross * oSplit.reserve + sponsorGross * sSplit.reserve).toFixed(2));
  const monthlyOwnerNetProfitUsd = Number((videoGross * vSplit.houseProfit + offerwallGross * oSplit.houseProfit + sponsorGross * sSplit.houseProfit).toFixed(2));
  const netMarginPct = monthlyGrossUsd > 0 ? Number(((monthlyOwnerNetProfitUsd / monthlyGrossUsd) * 100).toFixed(1)) : 50;

  return {
    ok: true,
    inputs: {
      dau: safeDau,
      videosPerUserPerDay: safeVideos,
      monthlySponsorCampaigns: safeSponsors
    },
    monthly: {
      videoGrossUsd: Number(videoGross.toFixed(2)),
      offerwallGrossUsd: Number(offerwallGross.toFixed(2)),
      sponsorGrossUsd: Number(sponsorGross.toFixed(2)),
      grossUsd: monthlyGrossUsd,
      playerPoolUsd: monthlyPlayerPoolUsd,
      reserveUsd: monthlyReserveUsd,
      ownerNetProfitUsd: monthlyOwnerNetProfitUsd
    },
    annual: {
      grossUsd: Number((monthlyGrossUsd * 12).toFixed(2)),
      ownerNetProfitUsd: Number((monthlyOwnerNetProfitUsd * 12).toFixed(2))
    },
    netMarginPct
  };
}
