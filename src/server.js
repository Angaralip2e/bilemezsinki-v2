import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSystemStore } from './db/store.js';
import { getDatabaseConfig } from './db/pgAdapter.js';
import { loadStoreSnapshot, saveStoreSnapshot } from './db/persistence.js';
import { generateCryptoRounds } from './predictionBot.js';
import { verifyWebhookSignature } from './addonEngine.js';
import {
  distributeGlobalBlock,
  getGlobalRanking,
  getTreasurySummary,
  recordExternalRevenue,
  requestLicensedPayout
} from './services/revenueAndBlockService.js';
import {
  copyProCoupon,
  playAndSettleCryptoRound,
  processCouponSettledEvent
} from './services/engagementService.js';
import { BILEMEZSINKI_REWARD_CATALOG } from './config/rewardCatalog.js';
import { redeemCatalogReward } from './services/shopRedeemService.js';
import { fetchCryptoKlines, fetchLiveCryptoPrices } from './services/marketFeedService.js';
import {
  appendAuditLog,
  evaluateAmlRisk,
  generateApmlComplianceReport,
  verifyUserKyc
} from './services/auditAndComplianceService.js';
import { processOfferwallPostback } from './services/offerwallPostbackService.js';
import {
  activateStreakFreeze,
  convertVirtualKpToCh,
  getClanWarStandings,
  registerPartnerReferral,
  spinDailyWheel
} from './services/growthService.js';
import {
  createSponsorCampaign,
  getPublicMediaKit,
  getSponsorReport,
  trackSponsorInteraction
} from './services/brandSponsorService.js';
import {
  consumeDailyQuota,
  getUserQuotaStatus,
  lockCryptoRoundSlot
} from './services/quotaGuardService.js';
import { createBlockScheduler } from './services/schedulerService.js';
import {
  claimDailyQuestBonus,
  getMonetizationOverview
} from './services/monetizationHubService.js';
import {
  getUserProfile,
  recordUserCoupon,
  updateUserProfile
} from './services/profileService.js';
import {
  claimSponsoredTournamentBonus,
  claimTournamentInviteBoost,
  getTournamentOverview,
  joinTournament,
  submitDerbyPick
} from './services/tournamentService.js';
import {
  getBulletinFeed,
  toggleMatchAlarm,
  toggleMatchFavorite
} from './services/bulletinService.js';
import {
  calculateOwnerProjection,
  claimPartnerCommission,
  getPartnerOverview,
  recordPartnerReferralActivity
} from './services/partnerService.js';
import {
  createOfferwallHold,
  getAdminHoldsOverview,
  getUserHoldsOverview,
  releaseMaturedHolds,
  resolveOfferwallHoldDays
} from './services/escrowHoldService.js';
import {
  getAdminEpinVaultSummary,
  getEpinStockCounts,
  getUserDeliveredCodes,
  importEpinCodes
} from './services/epinVaultService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_INDEX = path.resolve(__dirname, '../public/index.html');

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve({ raw, json: raw ? JSON.parse(raw) : {} });
      } catch (err) {
        reject(new Error('Geçersiz JSON gövdesi.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Bilemezsinki-Signature, X-Offerwall-Signature, X-Admin-Key'
  });
  res.end(JSON.stringify(payload));
}

export function createAddonServer({
  store = createSystemStore(),
  webhookSecret = process.env.WEBHOOK_SECRET || 'dev_bilemezsinki_secret',
  offerwallSecret = process.env.OFFERWALL_SECRET || 'dev_offerwall_secret',
  adminApiKey = process.env.ADMIN_API_KEY || '',
  requireKycForWithdraw = true,
  snapshotFile = process.env.SNAPSHOT_FILE || '',
  autoStartScheduler = false,
  blockIntervalMs = Number(process.env.BLOCK_INTERVAL_MS || 600000)
} = {}) {
  const startedAtMs = Date.now();
  const isAdminRequest = (req) => {
    if (!adminApiKey) return true; // Test/gelistirme modunda anahtar tanimlanmadiysa acik
    const key = req.headers['x-admin-key'];
    return typeof key === 'string' && key === adminApiKey;
  };

  if (snapshotFile) {
    loadStoreSnapshot(store, snapshotFile);
  }
  const persist = () => { if (snapshotFile) saveStoreSnapshot(store, snapshotFile); };

  if (store.treasury.grossRevenueUsd === 0) {
    recordExternalRevenue(store, {
      eventId: 'seed_b2b_launch',
      channel: 'b2b_sponsor',
      grossUsd: 40,
      note: 'Açılış Sponsorlu Kripto Turu'
    });
    persist();
  }

  let schedulerActive = false;
  const scheduler = createBlockScheduler(store, {
    intervalMs: blockIntervalMs,
    onDistributed: () => persist()
  });
  if (autoStartScheduler) {
    scheduler.start();
    schedulerActive = true;
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Bilemezsinki-Signature, X-Offerwall-Signature, X-Admin-Key'
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');

    try {
      if (req.method === 'GET' && url.pathname === '/') {
        if (fs.existsSync(PUBLIC_INDEX)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(fs.readFileSync(PUBLIC_INDEX, 'utf8'));
          return;
        }
        return sendJson(res, 200, { ok: true, service: 'Bilemezsinki 2.0 API' });
      }

      if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
        const safeName = path.basename(url.pathname);
        if (/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp|svg)$/.test(safeName)) {
          const assetPath = path.resolve(__dirname, '../public/assets', safeName);
          if (fs.existsSync(assetPath)) {
            const mime = safeName.endsWith('.svg')
              ? 'image/svg+xml; charset=utf-8'
              : safeName.endsWith('.png')
                ? 'image/png'
                : safeName.endsWith('.webp')
                  ? 'image/webp'
                  : 'image/jpeg';
            res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400' });
            res.end(fs.readFileSync(assetPath));
            return;
          }
        }
      }

      if (req.method === 'GET' && url.pathname === '/api/health') {
        const treasury = getTreasurySummary(store);
        return sendJson(res, 200, {
          ok: true,
          status: 'healthy',
          uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
          schedulerActive,
          isSolvent: treasury.isSolvent,
          blockNumber: store.blockNumber,
          kpMode: process.env.KP_MODE || 'virtual',
          db: getDatabaseConfig()
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/market/prices') {
        const feed = await fetchLiveCryptoPrices();
        return sendJson(res, 200, { ok: true, ...feed });
      }

      if (req.method === 'GET' && url.pathname === '/api/market/klines') {
        const symbol = url.searchParams.get('symbol') || 'BTC';
        const interval = url.searchParams.get('interval') || '15m';
        const limit = Number(url.searchParams.get('limit') || 24);
        const data = await fetchCryptoKlines({ symbol, interval, limit });
        return sendJson(res, 200, data);
      }

      if (req.method === 'GET' && url.pathname === '/api/growth/clans') {
        return sendJson(res, 200, { ok: true, clans: getClanWarStandings(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/convert-kp') {
        const { json } = await readJsonBody(req);
        const result = convertVirtualKpToCh(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/user/quotas') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, { ok: true, quotas: getUserQuotaStatus(store, uid) });
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/spin-wheel') {
        const { json } = await readJsonBody(req);
        const q = consumeDailyQuota(store, { userId: json.userId || 'u_demo', action: 'wheel' });
        if (!q.ok) return sendJson(res, 429, q);
        const result = spinDailyWheel(store, json);
        persist();
        return sendJson(res, 200, { ...result, quota: q, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/watch-video') {
        const { json } = await readJsonBody(req);
        const userId = json.userId || 'u_demo';
        const q = consumeDailyQuota(store, { userId, action: 'video' });
        if (!q.ok) return sendJson(res, 429, q);
        const rev = recordExternalRevenue(store, {
          eventId: json.eventId || `vid_${Date.now()}_${Math.random()}`,
          channel: 'rewarded_video',
          grossUsd: 0.015,
          userId,
          note: 'quick_watch_video'
        });
        const user = store.users.get(userId);
        if (user) {
          user.chPoints += 3;
          user.basePower += 15;
          user.lastActiveAt = new Date().toISOString();
        }
        persist();
        return sendJson(res, 200, { ok: true, gainedCh: 3, gainedGp: 15, quota: q, revenue: rev, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/streak-freeze') {
        const { json } = await readJsonBody(req);
        const q = consumeDailyQuota(store, { userId: json.userId || 'u_demo', action: 'streak' });
        if (!q.ok) return sendJson(res, 429, q);
        const result = activateStreakFreeze(store, json);
        persist();
        return sendJson(res, 200, { ...result, quota: q, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/referral') {
        const { json } = await readJsonBody(req);
        const result = registerPartnerReferral(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/coupons/play') {
        const { json } = await readJsonBody(req);
        const userId = json.userId || 'u_demo';
        const existingUser = store.users.get(userId);
        const eventId = json.eventId || `cpn_${Date.now()}_${Math.random()}`;
        const won = typeof json.forceWin === 'boolean' ? json.forceWin : Math.random() > 0.45;
        const result = processCouponSettledEvent(store, {
          eventId,
          userId,
          username: existingUser?.username || 'Sen (Oyuncu)',
          status: won ? 'WON' : 'LOST',
          totalOdds: Number(json.totalOdds) || 2.0,
          selectionCount: Number(json.selectionCount) || 1,
          isProPredictor: Boolean(existingUser?.isPro),
          dailyStreakDays: existingUser?.streakDays || 1,
          shieldedByVideo: Boolean(json.shieldedByVideo)
        });
        let coupon = null;
        if (!result.duplicate) {
          coupon = recordUserCoupon(store, {
            eventId,
            userId,
            status: result.effectiveStatus,
            totalOdds: Number(json.totalOdds) || 2.0,
            selectionCount: Number(json.selectionCount) || 1,
            selections: json.selections,
            shieldedByVideo: Boolean(json.shieldedByVideo),
            gainedPower: result.gainedPower,
            gainedCh: result.effectiveStatus === 'WON' ? Math.min(15, Math.max(2, Math.round((Number(json.totalOdds) || 1) * 3))) : 0
          });
        }
        persist();
        return sendJson(res, 200, { ok: true, ...result, coupon, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'GET' && url.pathname === '/api/sponsors/media-kit') {
        return sendJson(res, 200, { ok: true, mediaKit: getPublicMediaKit(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/sponsors/campaigns') {
        const { json } = await readJsonBody(req);
        const result = createSponsorCampaign(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/sponsors/track') {
        const { json } = await readJsonBody(req);
        const result = trackSponsorInteraction(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/sponsors/report') {
        const campaignId = url.searchParams.get('campaignId');
        const result = getSponsorReport(store, campaignId);
        return sendJson(res, result.ok ? 200 : 404, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/sponsors/leads') {
        const { json } = await readJsonBody(req);
        if (!json.brandName || !json.contact) {
          return sendJson(res, 400, { ok: false, reason: 'Marka adı ve iletişim bilgisi (E-posta/Telegram) zorunludur.' });
        }
        if (!store.sponsorLeads) store.sponsorLeads = [];
        const lead = {
          id: `lead_${store.sponsorLeads.length + 1}`,
          brandName: String(json.brandName).trim().slice(0, 80),
          contact: String(json.contact).trim().slice(0, 100),
          packageCode: json.packageCode || 'BRANDED_ROUND',
          note: String(json.note || '').trim().slice(0, 240),
          status: 'NEW',
          ts: new Date().toISOString()
        };
        store.sponsorLeads.unshift(lead);
        appendAuditLog(store, { eventType: 'SPONSOR_LEAD_RECEIVED', actorId: lead.brandName, payload: lead });
        persist();
        return sendJson(res, 200, { ok: true, lead });
      }

      if (req.method === 'GET' && url.pathname === '/api/sponsors/leads') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        return sendJson(res, 200, { ok: true, leads: store.sponsorLeads || [] });
      }

      if (req.method === 'GET' && url.pathname === '/api/monetization/overview') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        const overview = getMonetizationOverview(store, uid, { isAdmin: isAdminRequest(req) });
        return sendJson(res, 200, overview);
      }

      if (req.method === 'POST' && url.pathname === '/api/monetization/claim-daily-bonus') {
        const { json } = await readJsonBody(req);
        const result = claimDailyQuestBonus(store, json.userId || 'u_demo');
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        const currentUser = store.users.get(url.searchParams.get('userId') || 'u_demo') || null;
        const admin = isAdminRequest(req);
        const fullTreasury = getTreasurySummary(store);
        return sendJson(res, 200, {
          blockNumber: store.blockNumber,
          currentUser,
          rounds: generateCryptoRounds({ durationMinutes: 15 }),
          ranking: getGlobalRanking(store),
          copyCoupons: store.copyCoupons,
          clans: getClanWarStandings(store),
          shop: BILEMEZSINKI_REWARD_CATALOG,
          treasury: admin ? fullTreasury : { pendingPoolUsd: fullTreasury.pendingPoolUsd, isSolvent: fullTreasury.isSolvent },
          recentBlocks: store.ledgers.blocks.slice(0, 6),
          recentRevenue: admin ? store.ledgers.revenue.slice(-8).reverse() : [],
          auditCount: admin ? (store.auditChain || []).length : undefined
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/user/history') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        const powerHistory = store.ledgers.power.filter(x => x.userId === uid).slice(-20).reverse();
        const kpHistory = store.ledgers.usdt.filter(x => x.userId === uid).slice(-20).reverse();
        return sendJson(res, 200, { ok: true, userId: uid, powerHistory, kpHistory });
      }

      if (req.method === 'GET' && url.pathname === '/api/user/profile') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getUserProfile(store, uid));
      }

      if (req.method === 'POST' && url.pathname === '/api/user/profile') {
        const { json } = await readJsonBody(req);
        const result = updateUserProfile(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/tournaments/active') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getTournamentOverview(store, uid));
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/join') {
        const { json } = await readJsonBody(req);
        const result = joinTournament(store, { userId: json.userId || 'u_demo' });
        persist();
        return sendJson(res, 200, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/pick') {
        const { json } = await readJsonBody(req);
        const result = submitDerbyPick(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/invite') {
        const { json } = await readJsonBody(req);
        const result = claimTournamentInviteBoost(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/sponsor-bonus') {
        const { json } = await readJsonBody(req);
        const result = claimSponsoredTournamentBonus(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'GET' && url.pathname === '/api/bulletin') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        const category = url.searchParams.get('category') || 'Tümü';
        const q = url.searchParams.get('q') || '';
        const sort = url.searchParams.get('sort') || 'popular';
        return sendJson(res, 200, getBulletinFeed(store, { userId: uid, category, q, sort }));
      }

      if (req.method === 'POST' && url.pathname === '/api/bulletin/alarm') {
        const { json } = await readJsonBody(req);
        const result = toggleMatchAlarm(store, { userId: json.userId || 'u_demo', matchId: json.matchId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/bulletin/favorite') {
        const { json } = await readJsonBody(req);
        const result = toggleMatchFavorite(store, { userId: json.userId || 'u_demo', matchId: json.matchId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/partner/overview') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getPartnerOverview(store, uid));
      }

      if (req.method === 'POST' && url.pathname === '/api/partner/activity') {
        const { json } = await readJsonBody(req);
        const result = recordPartnerReferralActivity(store, {
          eventId: json.eventId,
          partnerId: json.partnerId || json.userId || 'u_demo',
          actionCount: json.actionCount
        });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/partner/claim') {
        const { json } = await readJsonBody(req);
        const result = claimPartnerCommission(store, { userId: json.userId || 'u_demo' });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/projection') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        const dau = url.searchParams.get('dau');
        const videosPerUserPerDay = url.searchParams.get('videos');
        const monthlySponsorCampaigns = url.searchParams.get('sponsors');
        return sendJson(res, 200, calculateOwnerProjection({ dau, videosPerUserPerDay, monthlySponsorCampaigns }));
      }

      if (req.method === 'GET' && url.pathname === '/api/comments') {
        const matchId = url.searchParams.get('matchId') || 'm1';
        if (!store.comments) store.comments = [];
        return sendJson(res, 200, { ok: true, comments: store.comments.filter(c => c.matchId === matchId) });
      }

      if (req.method === 'POST' && url.pathname === '/api/comments') {
        const { json } = await readJsonBody(req);
        if (!json.matchId || !json.text || String(json.text).trim().length < 2) {
          return sendJson(res, 400, { ok: false, reason: 'Geçerli bir yorum metni gereklidir.' });
        }
        if (!store.comments) store.comments = [];
        const comment = {
          id: `cmt_${store.comments.length + 1}`,
          matchId: json.matchId,
          author: json.author || 'Sen',
          text: String(json.text).trim().slice(0, 240),
          ts: new Date().toISOString()
        };
        store.comments.unshift(comment);
        persist();
        return sendJson(res, 200, { ok: true, comment });
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/apml-report') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        return sendJson(res, 200, { ok: true, report: generateApmlComplianceReport(store) });
      }

      if (req.method === 'GET' && url.pathname === '/widget.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(`
(function(){
  var el = document.getElementById('bs-crypto-addon');
  if(!el) return;
  el.innerHTML = '<div style="padding:12px;border:1px solid #334155;border-radius:12px;font-family:sans-serif;">' +
    '<strong>Bilemezsinki Kripto Kazanç Eklentisi</strong> — API Bağlı (Sırbistan AML/KYC Uyumlu · Tek Küresel Havuz)</div>';
})();`);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/kyc/verify') {
        const { json } = await readJsonBody(req);
        const result = verifyUserKyc(store, json);
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/postback/offerwall') {
        const { raw, json } = await readJsonBody(req);
        const sig = req.headers['x-offerwall-signature'];
        const result = processOfferwallPostback(store, {
          rawBody: raw,
          signature: sig,
          secret: offerwallSecret,
          payload: json
        });
        if (result.ok) persist();
        return sendJson(res, result.statusCode || 200, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/rounds/play') {
        const { json } = await readJsonBody(req);
        const lock = lockCryptoRoundSlot(store, { userId: json.userId || 'u_demo', symbol: json.symbol || 'BTC' });
        if (!lock.ok) return sendJson(res, 429, lock);
        const result = playAndSettleCryptoRound(store, json);
        persist();
        return sendJson(res, 200, { ...result, roundLock: lock, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/copy-coupon') {
        const { json } = await readJsonBody(req);
        const result = copyProCoupon(store, json);
        return sendJson(res, result.ok === false ? 400 : 200, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/webhook/coupon-settled') {
        const { raw, json } = await readJsonBody(req);
        const sig = req.headers['x-bilemezsinki-signature'];
        if (!verifyWebhookSignature(raw, sig, webhookSecret)) {
          return sendJson(res, 401, { ok: false, reason: 'Geçersiz HMAC-SHA256 webhook imzası.' });
        }
        const result = processCouponSettledEvent(store, json);
        return sendJson(res, 200, { ok: true, ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/revenue/record') {
        const { json } = await readJsonBody(req);
        const holdDays = (json.applyHold && json.channel === 'offerwall' && json.directOfferwallBonus && json.userId)
          ? resolveOfferwallHoldDays(Number(json.grossUsd))
          : 0;
        const result = recordExternalRevenue(store, {
          ...json,
          holdDirectBonus: holdDays > 0
        });
        let hold = null;
        if (!result.duplicate && holdDays > 0 && result.record.directUserPart > 0) {
          hold = createOfferwallHold(store, {
            transactionId: json.eventId || result.record.eventId,
            eventId: result.record.eventId,
            userId: json.userId,
            provider: json.provider || 'Offerwall',
            offerTitle: json.note || 'Offerwall Görevi',
            grossUsd: Number(json.grossUsd),
            amountUsd: result.record.directUserPart,
            holdDays
          });
        }
        if (!result.duplicate) persist();
        return sendJson(res, 200, { ok: true, ...result, holdDays, hold });
      }

      if (req.method === 'POST' && url.pathname === '/api/blocks/distribute') {
        const { json } = await readJsonBody(req);
        const result = distributeGlobalBlock(store, json);
        if (result.ok) {
          appendAuditLog(store, {
            eventType: 'GLOBAL_BLOCK_DISTRIBUTED',
            actorId: 'api',
            payload: { blockNumber: result.block.blockNumber, distributedUsd: result.block.distributedUsd }
          });
        }
        return sendJson(res, result.ok === false ? 400 : 200, result);
      }

      if (req.method === 'POST' && url.pathname === '/api/withdraw') {
        const { json } = await readJsonBody(req);
        const user = store.users.get(json.userId);
        if (requireKycForWithdraw && (!user || user.kycStatus !== 'VERIFIED')) {
          return sendJson(res, 403, { ok: false, reason: 'Sırbistan AML/CFT uyumu gereği çekim öncesi +18 KYC doğrulaması zorunludur.' });
        }
        const risk = evaluateAmlRisk(store, {
          userId: json.userId,
          amountUsd: json.amountUsd,
          deviceFingerprint: json.deviceFingerprint || '',
          ipAddress: req.socket?.remoteAddress || ''
        });
        if (!risk.allowed) {
          return sendJson(res, 403, { ok: false, reason: 'İşlem AML/çoklu hesap incelemesine alındı.', amlFlag: risk.flag });
        }
        const result = requestLicensedPayout(store, json);
        if (result.ok) {
          appendAuditLog(store, {
            eventType: 'LICENSED_PAYOUT_QUEUED',
            actorId: json.userId,
            payload: result.withdrawal
          });
        }
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/shop/catalog') {
        const counts = getEpinStockCounts(store);
        const items = BILEMEZSINKI_REWARD_CATALOG.map(item => ({
          ...item,
          stockCount: item.delivery === 'ANINDA_KOD' ? (counts[item.id] || 0) : null
        }));
        return sendJson(res, 200, { ok: true, items, stockCounts: counts });
      }

      if (req.method === 'POST' && url.pathname === '/api/shop/redeem') {
        const { json } = await readJsonBody(req);
        const result = redeemCatalogReward(store, json);
        if (result.ok) {
          const auditPayload = { ...result.redemption };
          delete auditPayload.deliveredCode;
          appendAuditLog(store, {
            eventType: 'SHOP_REWARD_REDEEMED',
            actorId: json.userId,
            payload: auditPayload
          });
          persist();
        }
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/user/holds') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getUserHoldsOverview(store, uid));
      }

      if (req.method === 'GET' && url.pathname === '/api/user/codes') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getUserDeliveredCodes(store, uid));
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/holds') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        return sendJson(res, 200, getAdminHoldsOverview(store));
      }

      if (req.method === 'POST' && url.pathname === '/api/admin/holds/release') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        const { json } = await readJsonBody(req);
        const result = releaseMaturedHolds(store, {
          holdId: json.holdId || null,
          force: Boolean(json.force)
        });
        if (result.releasedCount > 0) persist();
        return sendJson(res, 200, { ...result, overview: getAdminHoldsOverview(store) });
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/epin-vault') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        return sendJson(res, 200, getAdminEpinVaultSummary(store));
      }

      if (req.method === 'POST' && url.pathname === '/api/admin/epin-vault/import') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' });
        const { json } = await readJsonBody(req);
        const result = importEpinCodes(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      return sendJson(res, 404, { ok: false, reason: 'Uç nokta bulunamadı.' });
    } catch (err) {
      return sendJson(res, 400, { ok: false, reason: err.message || 'İstek hatası.' });
    }
  });

  server.on('close', () => {
    scheduler.stop();
    schedulerActive = false;
    persist();
  });

  return server;
}

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const port = Number(process.env.PORT || 4040);
  const server = createAddonServer({ autoStartScheduler: true });
  server.listen(port, () => {
    console.log(`Bilemezsinki 2.0 API hazır: http://localhost:${port} (10 dk otomatik blok zamanlayıcısı aktif)`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
