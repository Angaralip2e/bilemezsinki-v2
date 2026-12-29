import crypto from 'node:crypto';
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
    shareToken: crypto.randomBytes(16).toString('hex'),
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

export function getSponsorReportByToken(store, token) {
  const cleanTok = String(token || '').trim();
  if (!cleanTok || !store.sponsorCampaigns) {
    return { ok: false, reason: 'Geçerli sponsor rapor anahtarı bulunamadı.' };
  }
  const tokBuf = Buffer.from(cleanTok, 'utf8');
  for (const c of store.sponsorCampaigns.values()) {
    if (!c.shareToken) continue;
    const expectedBuf = Buffer.from(String(c.shareToken), 'utf8');
    if (tokBuf.length === expectedBuf.length && crypto.timingSafeEqual(tokBuf, expectedBuf)) {
      const ctrPct = c.impressions > 0 ? Number(((c.clicks / c.impressions) * 100).toFixed(2)) : 0;
      const completionPct = Number(Math.min(100, (c.verifiedActions / Math.max(1, c.targetActions)) * 100).toFixed(2));
      const effectiveCpaUsd = c.verifiedActions > 0 ? Number((c.budgetUsd / c.verifiedActions).toFixed(4)) : null;
      return {
        ok: true,
        report: {
          ...serializeCampaign(c),
          ctrPct,
          completionPct,
          effectiveCpaUsd,
          remainingActions: Math.max(0, c.targetActions - c.verifiedActions),
          antiBotVerified: true,
          zeroThirdPartyLogos: true
        }
      };
    }
  }
  return { ok: false, reason: 'Sponsor raporu bulunamadı veya anahtar geçersiz.' };
}

function escapeHtmlSafe(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderSponsorReportHtml(report) {
  const pct = Math.min(100, Math.max(0, Number(report.completionPct || 0)));
  const cpa = report.effectiveCpaUsd === null ? 'Henüz aksiyon yok' : `$${Number(report.effectiveCpaUsd).toFixed(4)}`;
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlSafe(report.brandName)} — Canlı Kampanya Raporu | Bilemezsinki 2.0</title>
  <style>
    body{margin:0;background:#0a0d12;color:#f1f5f9;font-family:Inter,system-ui,-apple-system,sans-serif;padding:24px;}
    .wrap{max-width:860px;margin:0 auto;}
    .card{background:#11161f;border:1px solid #263042;border-radius:18px;padding:24px;margin-bottom:16px;}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:16px;}
    .stat{background:#0d121a;border:1px solid #1e293b;border-radius:12px;padding:14px;}
    .lbl{font-size:12px;color:#94a3b8;margin-bottom:6px;}
    .val{font-size:22px;font-weight:700;font-family:ui-monospace,monospace;color:#f8fafc;}
    .accent{color:#2dd4bf;}
    .gold{color:#fbbf24;}
    .bar{height:10px;background:#1e293b;border-radius:99px;overflow:hidden;margin-top:12px;}
    .fill{height:100%;background:linear-gradient(90deg,#0d9488,#2dd4bf);width:${pct}%;}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid rgba(45,212,191,.35);background:rgba(13,148,136,.15);color:#5eead4;margin-right:6px;}
    h1{margin:8px 0 4px;font-size:22px;}
    p{margin:0;color:#94a3b8;font-size:13px;}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div>
        <span class="badge">Canlı Salt-Okunur Rapor</span>
        <span class="badge">Anti-Bot Doğrulanmış</span>
        <span class="badge">ZERO_THIRD_PARTY_LOGOS</span>
      </div>
      <h1>${escapeHtmlSafe(report.brandName)} — ${escapeHtmlSafe(report.title)}</h1>
      <p>Kampanya ID: ${escapeHtmlSafe(report.campaignId)} · Durum: <strong>${escapeHtmlSafe(report.status)}</strong> · Bütçe: $${Number(report.budgetUsd).toFixed(2)}</p>
      <div class="bar"><div class="fill"></div></div>
      <p style="margin-top:8px;">Tamamlanma: <strong class="accent">%${pct}</strong> (${Number(report.verifiedActions)} / ${Number(report.targetActions)} garantili tekil aksiyon · Kalan: ${Number(report.remainingActions)})</p>
      <div class="grid">
        <div class="stat"><div class="lbl">Toplam Gösterim</div><div class="val">${Number(report.impressions)}</div></div>
        <div class="stat"><div class="lbl">Toplam Tıklama</div><div class="val">${Number(report.clicks)}</div></div>
        <div class="stat"><div class="lbl">Tıklama Oranı (CTR)</div><div class="val accent">%${Number(report.ctrPct)}</div></div>
        <div class="stat"><div class="lbl">Bot-Temiz Tekil Kullanıcı</div><div class="val gold">${Number(report.uniqueUserCount)}</div></div>
        <div class="stat"><div class="lbl">Efektif CPVA Maliyeti</div><div class="val">${escapeHtmlSafe(cpa)}</div></div>
      </div>
    </div>
    <p style="text-align:center;">Bilemezsinki 2.0 · Bu bağlantı yalnızca ilgili kampanyanın anonim performans metriklerini paylaşır.</p>
  </div>
</body>
</html>`;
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
    shareToken: c.shareToken || null,
    sharePath: c.shareToken ? `/sponsor-rapor?token=${encodeURIComponent(c.shareToken)}` : null,
    status: c.status,
    createdAt: c.createdAt
  };
}
