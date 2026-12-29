import crypto from 'node:crypto';
import { verifyWebhookSignature } from '../addonEngine.js';
import { ensureUser, HIGH_MARGIN_SPLITS } from '../db/store.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';
import { clawbackHeldOfferwall, createOfferwallHold, resolveOfferwallHoldDays } from './escrowHoldService.js';
import { appendAuditLog } from './auditAndComplianceService.js';

const TIER_1_COUNTRIES = new Set(['US', 'GB', 'DE', 'CA', 'AU', 'NL', 'CH', 'SE', 'NO']);
const TIER_2_COUNTRIES = new Set(['RS', 'FR', 'ES', 'IT', 'PL', 'AT', 'BE', 'AE', 'EU']);

/**
 * Telifsiz, sifir ucuncu parti marka logolu yuksek CPA partner katalogu.
 * Kasa Zirhi: %60 net kasa kari, %10 rezerv, %22.5 KP havuzu, %7.5 CH & Partner fonu.
 */
export const CPA_PARTNER_OFFERS = [
  {
    id: 'cpa_vpn_pro',
    title: 'Gizlilik & VPN 30 Gün Deneme',
    category: 'VPN / Güvenlik',
    grossUsd: 12.00,
    tier1GrossUsd: 18.00,
    regions: ['US', 'GB', 'DE', 'EU', 'TR', 'RS'],
    holdDays: 30,
    actionLabel: 'Ücretsiz deneme başlat ve doğrulat',
    destinationTemplate: 'https://partner.example/vpn?subid={click_id}'
  },
  {
    id: 'cpa_fintech_app',
    title: 'Dijital Banka / Fintech Hesap Açılışı',
    category: 'Fintech',
    grossUsd: 16.00,
    tier1GrossUsd: 24.00,
    regions: ['US', 'GB', 'DE', 'EU', 'RS'],
    holdDays: 30,
    actionLabel: 'Hesap oluştur ve KYC onayla',
    destinationTemplate: 'https://partner.example/fintech?subid={click_id}'
  },
  {
    id: 'cpa_game_store',
    title: 'Dijital Oyun Mağazası İlk Görev',
    category: 'Oyun',
    grossUsd: 6.50,
    tier1GrossUsd: 10.00,
    regions: ['TR', 'RS', 'EU', 'US', 'GB', 'DE'],
    holdDays: 14,
    actionLabel: 'İlk ücretsiz oyun görevini tamamla',
    destinationTemplate: 'https://partner.example/gamestore?subid={click_id}'
  },
  {
    id: 'cpa_cloud_host',
    title: 'Bulut Sunucu / Domain Denemesi',
    category: 'Teknoloji',
    grossUsd: 20.00,
    tier1GrossUsd: 32.00,
    regions: ['US', 'GB', 'DE', 'EU', 'TR', 'RS'],
    holdDays: 30,
    actionLabel: 'Test sunucusu oluştur ve doğrulat',
    destinationTemplate: 'https://partner.example/cloud?subid={click_id}'
  }
];

function ensureClicks(store) {
  if (!Array.isArray(store.cpaClicks)) store.cpaClicks = [];
  return store.cpaClicks;
}

export function resolveGeoProfile(countryCode = 'TR') {
  const code = String(countryCode || 'TR').trim().toUpperCase().slice(0, 2) || 'TR';
  if (TIER_1_COUNTRIES.has(code)) {
    return {
      country: code,
      tier: 'TIER_1',
      label: 'Tier-1 Global (US/UK/DE)',
      estimatedVideoEcpmUsd: 0.030,
      defaultLang: 'en',
      multiplierLabel: '3.7× eCPM',
      providerOrder: ['BitLabs', 'Torox', 'CPXResearch']
    };
  }
  if (TIER_2_COUNTRIES.has(code)) {
    return {
      country: code,
      tier: 'TIER_2',
      label: 'Avrupa / Sırbistan',
      estimatedVideoEcpmUsd: 0.016,
      defaultLang: 'en',
      multiplierLabel: '2.0× eCPM',
      providerOrder: ['CPXResearch', 'BitLabs', 'Torox']
    };
  }
  return {
    country: code,
    tier: 'TIER_TR',
    label: 'Türkiye / Bölgesel',
    estimatedVideoEcpmUsd: 0.008,
    defaultLang: 'tr',
    multiplierLabel: '1.0× eCPM',
    providerOrder: ['CPXResearch', 'Torox', 'BitLabs']
  };
}

export function getGeoSortedCpaOffers(store, { country = 'TR', userId = 'u_demo' } = {}) {
  const geo = resolveGeoProfile(country);
  const directKpRatio = HIGH_MARGIN_SPLITS.offerwall.kpPool * 0.60; // 13.5% direct user share
  const clicks = ensureClicks(store);
  const userClicks = clicks.filter(c => c.userId === userId).slice(0, 10);

  const offers = CPA_PARTNER_OFFERS.map(o => {
    const eligible = o.regions.includes(geo.country) || (geo.tier === 'TIER_1' && o.regions.includes('US')) || (geo.tier === 'TIER_2' && o.regions.includes('EU'));
    const effectiveGrossUsd = geo.tier === 'TIER_1' ? o.tier1GrossUsd : o.grossUsd;
    const estUserKp = Math.round(effectiveGrossUsd * directKpRatio * 100);
    const estHouseProfitUsd = Number((effectiveGrossUsd * HIGH_MARGIN_SPLITS.offerwall.houseProfit).toFixed(2));
    return {
      id: o.id,
      title: o.title,
      category: o.category,
      actionLabel: o.actionLabel,
      regions: o.regions,
      eligible,
      holdDays: o.holdDays,
      grossUsd: o.grossUsd,
      tier1GrossUsd: o.tier1GrossUsd,
      effectiveGrossUsd,
      estUserKp,
      estHouseProfitUsd
    };
  });

  offers.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return b.effectiveGrossUsd - a.effectiveGrossUsd;
  });

  return {
    ok: true,
    geo,
    zeroThirdPartyLogos: true,
    offers,
    recentClicks: userClicks
  };
}

export function createCpaOutboundClick(store, { userId, offerId, country = 'TR' } = {}) {
  const offer = CPA_PARTNER_OFFERS.find(o => o.id === offerId);
  if (!offer) {
    return { ok: false, statusCode: 404, reason: 'CPA partner teklifi bulunamadı.' };
  }
  const geo = resolveGeoProfile(country);
  ensureUser(store, userId);

  const clickId = `cpa_${crypto.randomBytes(8).toString('hex')}`;
  const effectiveGrossUsd = geo.tier === 'TIER_1' ? offer.tier1GrossUsd : offer.grossUsd;
  const trackingUrl = offer.destinationTemplate.replace('{click_id}', encodeURIComponent(clickId));

  const clickRecord = {
    clickId,
    userId,
    offerId: offer.id,
    offerTitle: offer.title,
    country: geo.country,
    tier: geo.tier,
    expectedGrossUsd: effectiveGrossUsd,
    holdDays: offer.holdDays,
    status: 'CLICKED',
    trackingUrl,
    createdAt: new Date().toISOString()
  };

  const clicks = ensureClicks(store);
  clicks.unshift(clickRecord);
  if (clicks.length > 500) store.cpaClicks = clicks.slice(0, 500);

  appendAuditLog(store, {
    eventType: 'CPA_CLICK_TRACKED',
    actorId: userId,
    payload: { clickId, offerId: offer.id, country: geo.country, expectedGrossUsd: effectiveGrossUsd }
  });

  return {
    ok: true,
    click: clickRecord
  };
}

export function processCpaConversionPostback(store, {
  rawBody,
  signature,
  secret,
  payload
}) {
  if (!verifyWebhookSignature(rawBody, signature, secret)) {
    return { ok: false, statusCode: 401, reason: 'Geçersiz CPA S2S imzası.' };
  }

  const { clickId, transactionId, grossUsd, status = 'COMPLETED' } = payload || {};
  if (!clickId || !transactionId) {
    return { ok: false, statusCode: 400, reason: 'Eksik CPA postback alanı (clickId, transactionId).' };
  }

  const clicks = ensureClicks(store);
  const click = clicks.find(c => c.clickId === clickId);
  if (!click) {
    return { ok: false, statusCode: 404, reason: 'Geçerli CPA tıklama kaydı (clickId) bulunamadı.' };
  }

  const offer = CPA_PARTNER_OFFERS.find(o => o.id === click.offerId);
  const finalGross = Number.isFinite(Number(grossUsd)) && Number(grossUsd) > 0
    ? Number(grossUsd)
    : Number(click.expectedGrossUsd || offer?.grossUsd || 0);

  if (status === 'CHARGEBACK') {
    const cbKey = `cpa_cb_${transactionId}`;
    if (store.processedEvents.has(cbKey)) {
      return { ok: true, statusCode: 200, duplicate: true };
    }
    store.processedEvents.add(cbKey);
    const heldCb = clawbackHeldOfferwall(store, { transactionId, userId: click.userId });
    click.status = 'CHARGEBACK';
    appendAuditLog(store, {
      eventType: 'CPA_CONVERSION_CHARGEBACK',
      actorId: click.userId,
      payload: { clickId, transactionId, offerId: click.offerId, fromHold: heldCb.found, clawbackUsd: heldCb.clawbackUsd || 0 }
    });
    return {
      ok: true,
      statusCode: 200,
      action: 'CHARGEBACK_APPLIED',
      fromHold: heldCb.found,
      clawbackUsd: heldCb.clawbackUsd || 0
    };
  }

  if (finalGross <= 0) {
    return { ok: false, statusCode: 400, reason: 'Geçersiz CPA brüt tutarı.' };
  }

  const holdDays = Math.max(offer?.holdDays || 0, resolveOfferwallHoldDays(finalGross));
  const rev = recordExternalRevenue(store, {
    eventId: `cpa_conv_${transactionId}`,
    channel: 'offerwall',
    grossUsd: finalGross,
    userId: click.userId,
    directOfferwallBonus: true,
    holdDirectBonus: holdDays > 0,
    note: `CPA:${click.offerId}:${clickId}`
  });

  let hold = null;
  if (!rev.duplicate && holdDays > 0 && rev.record.directUserPart > 0) {
    hold = createOfferwallHold(store, {
      transactionId,
      eventId: rev.record.eventId,
      userId: click.userId,
      provider: 'CPA_PARTNER',
      offerTitle: click.offerTitle,
      grossUsd: finalGross,
      amountUsd: rev.record.directUserPart,
      holdDays
    });
  }

  if (!rev.duplicate) {
    click.status = 'CONVERTED';
    click.convertedAt = new Date().toISOString();
    click.transactionId = transactionId;
    appendAuditLog(store, {
      eventType: 'CPA_CONVERSION_COMPLETED',
      actorId: click.userId,
      payload: { clickId, transactionId, offerId: click.offerId, grossUsd: finalGross, holdDays }
    });
  }

  return {
    ok: true,
    statusCode: 200,
    ...rev,
    holdDays,
    hold,
    userId: click.userId,
    clickId
  };
}
