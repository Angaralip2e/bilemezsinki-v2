import { addPowerLedger, ensureUser } from '../db/store.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';
import { appendAuditLog } from './auditAndComplianceService.js';

/**
 * Self-Service B2B Reklamveren & Sponsorluk Motoru
 * - Markalar botlara degil, yalnizca dogrulanmis aktif kullanici etkilesimine odeme yapar.
 * - Her pesin kampanya butcesinde %55 kasa net kar, %10 rezerv, %35 KP blok havuzu kilitlenir.
 */
export function createSponsorCampaign(store, {
  eventId,
  brandName,
  title,
  campaignType = 'BRANDED_ROUND', // 'BRANDED_ROUND' | 'VERIFIED_ACTION' | 'DERBY_NIGHT'
  budgetUsd,
  targetActions = 1000,
  rewardGpPerAction = 80
}) {
  if (!brandName || !title) {
    return { ok: false, reason: 'Marka adı ve kampanya başlığı zorunludur.' };
  }
  const budget = Number(budgetUsd);
  if (!Number.isFinite(budget) || budget < 100) {
    return { ok: false, reason: 'Minimum B2B sponsorluk kampanya bütçesi $100.' };
  }

  if (!store.sponsorCampaigns) store.sponsorCampaigns = new Map();
  const campaignId = `cmp_${store.sponsorCampaigns.size + 1}`;
  const revEventId = eventId || `b2b_${campaignId}_${Date.now()}`;

  const rev = recordExternalRevenue(store, {
    eventId: revEventId,
    channel: 'b2b_sponsor',
    grossUsd: budget,
    note: `${brandName}:${title}`
  });

  if (rev.duplicate) {
    return { ok: false, duplicate: true, reason: 'Bu kampanya ödemesi daha önce işlendi.' };
  }

  const campaign = {
    campaignId,
    brandName,
    title,
    campaignType,
    budgetUsd: budget,
    targetActions: Math.max(1, Number(targetActions) || 1000),
    rewardGpPerAction,
    impressions: 0,
    clicks: 0,
    verifiedActions: 0,
    uniqueUsers: new Set(),
    status: 'ACTIVE',
    createdAt: new Date().toISOString()
  };

  store.sponsorCampaigns.set(campaignId, campaign);

  appendAuditLog(store, {
    eventType: 'B2B_SPONSOR_CAMPAIGN_CREATED',
    actorId: brandName,
    payload: { campaignId, campaignType, budgetUsd: budget, houseProfitUsd: rev.record.houseProfitPart }
  });

  return {
    ok: true,
    campaign: serializeCampaign(campaign),
    revenueSplit: rev.record
  };
}

export function trackSponsorInteraction(store, { campaignId, userId, actionType = 'IMPRESSION' }) {
  if (!store.sponsorCampaigns || !store.sponsorCampaigns.has(campaignId)) {
    return { ok: false, reason: 'Kampanya bulunamadı.' };
  }
  const c = store.sponsorCampaigns.get(campaignId);
  if (c.status !== 'ACTIVE') {
    return { ok: false, reason: 'Kampanya artık aktif değil.' };
  }

  if (actionType === 'IMPRESSION') {
    c.impressions += 1;
  } else if (actionType === 'CLICK') {
    c.clicks += 1;
  } else if (actionType === 'VERIFIED_ACTION') {
    if (!userId) return { ok: false, reason: 'Doğrulanmış aksiyon için userId zorunludur.' };
    if (c.uniqueUsers.has(userId)) {
      return { ok: true, duplicateUserAction: true, campaign: serializeCampaign(c) };
    }
    ensureUser(store, userId);
    c.uniqueUsers.add(userId);
    c.verifiedActions += 1;
    addPowerLedger(store, {
      userId,
      delta: c.rewardGpPerAction,
      reason: `sponsor_campaign:${campaignId}`,
      refId: campaignId
    });
    if (c.verifiedActions >= c.targetActions) {
      c.status = 'COMPLETED';
    }
  } else {
    return { ok: false, reason: 'Geçersiz actionType (IMPRESSION | CLICK | VERIFIED_ACTION).' };
  }

  return { ok: true, campaign: serializeCampaign(c) };
}

export function getSponsorReport(store, campaignId) {
  if (!store.sponsorCampaigns || !store.sponsorCampaigns.has(campaignId)) {
    return { ok: false, reason: 'Kampanya bulunamadı.' };
  }
  const c = store.sponsorCampaigns.get(campaignId);
  const ctrPct = c.impressions > 0 ? Number(((c.clicks / c.impressions) * 100).toFixed(2)) : 0;
  const completionPct = Number(((c.verifiedActions / c.targetActions) * 100).toFixed(2));
  const effectiveCpaUsd = c.verifiedActions > 0 ? Number((c.budgetUsd / c.verifiedActions).toFixed(4)) : null;

  return {
    ok: true,
    report: {
      ...serializeCampaign(c),
      ctrPct,
      completionPct,
      effectiveCpaUsd
    }
  };
}

/**
 * Reklamverenler icin Canli Medya Kiti & Telif-Temiz Guvence Ozeti
 */
export function getPublicMediaKit(store) {
  const activeCampaigns = store.sponsorCampaigns
    ? Array.from(store.sponsorCampaigns.values()).filter(c => c.status === 'ACTIVE').length
    : 0;

  return {
    platform: 'Bilemezsinki 2.0',
    copyrightPolicy: 'ZERO_THIRD_PARTY_LOGOS — %100 özgün vektör tasarım, resmi piyasa/fikstür API verisi, telif riski sıfır.',
    antiBotGuarantee: 'Cloudflare Turnstile + cihaz parmak izi + tekil kullanıcı doğrulaması',
    unitPriceUsd: 0.05,
    guarantees: [
      'Sıfır Bot / Sıfır Boşa Bütçe: Aynı kullanıcı bir kampanyada yalnızca 1 kez sayılır.',
      'Hedef Garantisi: Süre doldu bitti yok; satın alınan tekil aksiyon tamamlanana kadar kampanya çalışır.',
      'Sıfır Telif Riski: Hiçbir kulüp/lig logosu kullanılmaz, marka güvenliği korunur.',
      'Canlı Şeffaf Rapor: Gösterim, tıklama ve tamamlanan tekil aksiyon anlık raporlanır.'
    ],
    liveStats: {
      registeredUsers: store.users.size,
      totalBlocksDistributed: store.ledgers.blocks.length,
      activeSponsorCampaigns: activeCampaigns
    },
    packages: [
      {
        code: 'PILOT_CPVA',
        name: 'Pilot Test Paketi',
        minBudgetUsd: 100,
        guaranteedActions: 2000,
        pricePerActionUsd: 0.05,
        estReach: '2.000 garantili tekil aksiyon — hedef dolana kadar yayında'
      },
      {
        code: 'BRANDED_ROUND',
        name: 'Markalı Tahmin Turu',
        minBudgetUsd: 300,
        guaranteedActions: 6000,
        pricePerActionUsd: 0.05,
        estReach: '6.000 garantili tekil aksiyon + kategori içi marka görünürlüğü'
      },
      {
        code: 'CUSTOM_DERBY',
        name: 'Özel Derbi / Ana Sponsor',
        minBudgetUsd: 500,
        guaranteedActions: null,
        pricePerActionUsd: null,
        estReach: 'O günkü gerçek aktif oyuncu sayısına göre özel teklif'
      }
    ]
  };
}

function serializeCampaign(c) {
  return {
    campaignId: c.campaignId,
    brandName: c.brandName,
    title: c.title,
    campaignType: c.campaignType,
    budgetUsd: c.budgetUsd,
    targetActions: c.targetActions,
    impressions: c.impressions,
    clicks: c.clicks,
    verifiedActions: c.verifiedActions,
    uniqueUserCount: c.uniqueUsers.size,
    status: c.status,
    createdAt: c.createdAt
  };
}
