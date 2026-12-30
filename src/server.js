import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSystemStore } from './db/store.js';
import { connectPgPool, createPgSnapshotAdapter, getDatabaseConfig } from './db/pgAdapter.js';
import { hydrateStoreState, loadStoreSnapshot, saveStoreSnapshot, serializeStoreState } from './db/persistence.js';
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
import { BILEMEZSINKI_REWARD_CATALOG, getRewardById } from './config/rewardCatalog.js';
import { equipUserCosmetic, redeemCatalogReward } from './services/shopRedeemService.js';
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
  claimVideoRaffleTicket,
  convertVirtualKpToCh,
  getClanWarStandings,
  registerPartnerReferral,
  spinDailyWheel,
  unlockCryptoSignalByVideo
} from './services/growthService.js';
import {
  createSponsorCampaign,
  getPublicMediaKit,
  getSponsorReport,
  getSponsorReportByToken,
  renderSponsorReportHtml,
  trackSponsorInteraction
} from './services/brandSponsorService.js';
import {
  createCpaOutboundClick,
  getGeoSortedCpaOffers,
  processCpaConversionPostback,
  resolveGeoProfile
} from './services/cpaAffiliateService.js';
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
import {
  loginAccount,
  loginWithBilemezsinkiSso,
  registerAccount,
  revokeSessionToken,
  verifySessionToken
} from './services/authService.js';
import {
  checkRateLimit,
  evaluateUserTrustScore,
  getAdminSecurityOverview,
  recordBlockedEvent,
  setUserBanStatus,
  trackDeviceAndIp,
  validateReferralAntiCheat,
  verifyRewardedAdProof,
  verifyTurnstileToken
} from './services/antiCheatService.js';
import {
  getBridgeStatus,
  importLegacyCoupons,
  importLegacyUsers
} from './services/bilemezsinkiBridgeService.js';
import {
  processBitlabsGetPostback,
  processCpxGetPostback,
  processToroxGetPostback
} from './services/offerwallProviderAdapters.js';
import { fetchLiveSportsBulletin } from './services/sportsFeedAdapter.js';
import {
  getLegalDocument,
  listLegalDocuments,
  renderLegalPageHtml
} from './services/legalPagesService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_INDEX = path.resolve(__dirname, '../public/index.html');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

function readJsonBody(req, maxBytes = 262144) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let byteCount = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      byteCount += Buffer.byteLength(chunk);
      if (byteCount > maxBytes) {
        settled = true;
        const err = new Error('İstek gövdesi izin verilen boyut sınırını aştı.');
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve({ raw, json: raw ? JSON.parse(raw) : {} });
      } catch (err) {
        reject(new Error('Geçersiz JSON gövdesi.'));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '';
}

function getBearerToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

export function createAddonServer({
  store = createSystemStore(),
  webhookSecret = process.env.WEBHOOK_SECRET || 'dev_bilemezsinki_secret',
  offerwallSecret = process.env.OFFERWALL_SECRET || 'dev_offerwall_secret',
  adminApiKey = process.env.ADMIN_API_KEY || '',
  requireKycForWithdraw = true,
  requireAuth = process.env.REQUIRE_AUTH === 'true' || process.env.NODE_ENV === 'production',
  strictSecurity = process.env.STRICT_SECURITY === 'true' || process.env.NODE_ENV === 'production',
  jwtSecret = process.env.JWT_SECRET || 'bilemezsinki_dev_jwt_secret',
  ssoSecret = process.env.SSO_SECRET || webhookSecret,
  turnstileSecret = process.env.TURNSTILE_SECRET_KEY || '',
  turnstileFetch = globalThis.fetch,
  adSsvSecret = process.env.AD_SSV_SECRET || '',
  allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean),
  rateLimitGeneral = 120,
  rateLimitSensitive = 30,
  snapshotFile = process.env.SNAPSHOT_FILE || '',
  pgAdapter = null,
  turnstileSiteKey = process.env.TURNSTILE_SITE_KEY || '',
  bitlabsSecret = process.env.BITLABS_SECRET || '',
  cpxSecret = process.env.CPX_SECRET || '',
  toroxSecret = process.env.TOROX_SECRET || '',
  cpaSecret = process.env.CPA_SECRET || offerwallSecret,
  sportsApiKey = process.env.SPORTS_API_KEY || '',
  sportsFeedUrl = process.env.SPORTS_FEED_URL || '',
  sportsFetch = globalThis.fetch,
  autoStartScheduler = false,
  blockIntervalMs = Number(process.env.BLOCK_INTERVAL_MS || 600000)
} = {}) {
  const startedAtMs = Date.now();
  const pgState = {
    adapter: pgAdapter,
    connected: Boolean(pgAdapter),
    lastSavedAt: null,
    lastError: null,
    saveChain: Promise.resolve()
  };
  const buildCorsHeaders = (req) => {
    const reqOrigin = req?.headers?.origin || '';
    const allowOrigin = allowedOrigins.length > 0
      ? (allowedOrigins.includes(reqOrigin) ? reqOrigin : allowedOrigins[0])
      : '*';
    return {
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Device-Fingerprint, X-Bilemezsinki-Signature, X-Offerwall-Signature, X-CPA-Signature, X-Admin-Key'
    };
  };
  const sendJson = (res, statusCode, payload, extraHeaders = {}, req = null) => {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...buildCorsHeaders(req),
      ...extraHeaders
    });
    res.end(JSON.stringify(payload));
  };
  const isAdminRequest = (req) => {
    if (!adminApiKey) return !strictSecurity;
    const key = typeof req.headers['x-admin-key'] === 'string' ? req.headers['x-admin-key'] : '';
    const a = Buffer.from(key, 'utf8');
    const b = Buffer.from(String(adminApiKey), 'utf8');
    const ok = a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!ok) {
      recordBlockedEvent(store, {
        eventType: 'ADMIN_AUTH_FAILED',
        ipAddress: getClientIp(req),
        reason: `Yetkisiz admin denemesi: ${req.url || ''}`
      });
    }
    return ok;
  };
  const resolveActor = (req, fallbackUserId = 'u_demo') => {
    const token = getBearerToken(req);
    if (token) {
      const check = verifySessionToken(store, token, jwtSecret);
      if (!check.ok) return { ok: false, statusCode: check.banned ? 403 : 401, reason: check.reason };
      return { ok: true, authenticated: true, userId: check.userId, role: check.role };
    }
    const uid = fallbackUserId || 'u_demo';
    const existing = store.users.get(uid);
    if (existing && existing.banned) {
      return { ok: false, statusCode: 403, reason: 'Hesabınız güvenlik incelemesi nedeniyle askıya alındı.' };
    }
    return { ok: true, authenticated: false, userId: uid, role: 'guest' };
  };
  const requireUserActor = (req, fallbackUserId = 'u_demo') => {
    const actor = resolveActor(req, fallbackUserId);
    if (!actor.ok) return actor;
    if (requireAuth && !actor.authenticated) {
      return { ok: false, statusCode: 401, reason: 'Bu işlem için oturum açmanız gereklidir.' };
    }
    const fp = String(req.headers['x-device-fingerprint'] || '').trim();
    const ip = getClientIp(req);
    if (fp || ip) trackDeviceAndIp(store, { userId: actor.userId, deviceFingerprint: fp, ipAddress: ip });
    return actor;
  };

  if (snapshotFile) {
    loadStoreSnapshot(store, snapshotFile);
  }
  const persist = () => {
    if (snapshotFile) saveStoreSnapshot(store, snapshotFile);
    if (pgState.adapter) {
      const snapshotObj = serializeStoreState(store);
      pgState.saveChain = pgState.saveChain
        .then(() => pgState.adapter.saveSnapshot(snapshotObj))
        .then(() => {
          pgState.lastSavedAt = new Date().toISOString();
          pgState.lastError = null;
        })
        .catch((err) => {
          pgState.lastError = err.message || String(err);
        });
    }
  };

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
      res.writeHead(204, buildCorsHeaders(req));
      res.end();
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const clientIp = getClientIp(req);
    const deviceFpHeader = String(req.headers['x-device-fingerprint'] || '').trim();

    if (url.pathname.startsWith('/api/') && url.pathname !== '/api/health') {
      const sensitive = url.pathname.startsWith('/api/auth/')
        || url.pathname.startsWith('/api/admin/')
        || url.pathname === '/api/shop/redeem'
        || url.pathname === '/api/withdraw'
        || url.pathname === '/api/growth/referral'
        || url.pathname === '/api/tournaments/invite';
      const rl = checkRateLimit(store, {
        key: `${clientIp || 'unknown'}:${sensitive ? 'sensitive' : 'general'}`,
        limit: sensitive ? rateLimitSensitive : rateLimitGeneral,
        windowMs: 60000,
        ipAddress: clientIp
      });
      if (!rl.ok) {
        return sendJson(res, 429, { ok: false, reason: rl.reason, retryAfterSec: rl.retryAfterSec }, { 'Retry-After': String(rl.retryAfterSec) }, req);
      }
    }

    try {
      if (req.method === 'GET' && url.pathname === '/sso/bilemezsinki') {
        const externalUserId = url.searchParams.get('uid') || url.searchParams.get('externalUserId') || '';
        const username = url.searchParams.get('user') || url.searchParams.get('username') || '';
        const email = url.searchParams.get('email') || '';
        const timestamp = url.searchParams.get('ts') || url.searchParams.get('timestamp') || '';
        const signature = url.searchParams.get('sig') || url.searchParams.get('signature') || '';
        const rawNext = url.searchParams.get('next') || '/';
        const safeNext = (rawNext.startsWith('/') && !rawNext.startsWith('//')) ? rawNext : '/';
        const result = loginWithBilemezsinkiSso(store, {
          externalUserId,
          username,
          email,
          timestamp,
          signature,
          ssoSecret,
          jwtSecret
        });
        if (!result.ok) {
          res.writeHead(result.statusCode || 401, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...SECURITY_HEADERS
          });
          res.end(JSON.stringify({ ok: false, reason: result.reason }));
          return;
        }
        trackDeviceAndIp(store, { userId: result.user.id, deviceFingerprint: deviceFpHeader, ipAddress: clientIp });
        persist();
        res.writeHead(302, {
          Location: `${safeNext}#sso_token=${encodeURIComponent(result.token)}`,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS
        });
        res.end();
        return;
      }

      if (req.method === 'GET' && url.pathname === '/') {
        if (fs.existsSync(PUBLIC_INDEX)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
          res.end(fs.readFileSync(PUBLIC_INDEX, 'utf8'));
          return;
        }
        return sendJson(res, 200, { ok: true, service: 'Bilemezsinki 2.0 API' });
      }

      if (req.method === 'GET' && url.pathname === '/manifest.json') {
        const mfPath = path.resolve(__dirname, '../public/manifest.json');
        if (fs.existsSync(mfPath)) {
          res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', ...SECURITY_HEADERS });
          res.end(fs.readFileSync(mfPath, 'utf8'));
          return;
        }
      }

      if (req.method === 'GET' && url.pathname === '/sw.js') {
        const swPath = path.resolve(__dirname, '../public/sw.js');
        if (fs.existsSync(swPath)) {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
          res.end(fs.readFileSync(swPath, 'utf8'));
          return;
        }
      }

      if (req.method === 'GET' && url.pathname === '/sponsor-rapor') {
        const token = url.searchParams.get('token') || '';
        const found = getSponsorReportByToken(store, token);
        if (!found.ok) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
          res.end('<!DOCTYPE html><html lang="tr"><body style="background:#0a0d12;color:#f1f5f9;font-family:sans-serif;padding:40px;text-align:center;"><h2>Sponsor Raporu Bulunamadı</h2><p>Rapor bağlantısı geçersiz veya süresi dolmuş.</p></body></html>');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
        res.end(renderSponsorReportHtml(found.report));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/robots.txt') {
        const robotsPath = path.resolve(__dirname, '../public/robots.txt');
        if (fs.existsSync(robotsPath)) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
          res.end(fs.readFileSync(robotsPath, 'utf8'));
          return;
        }
      }

      if (req.method === 'GET' && url.pathname === '/sitemap.xml') {
        const sitemapPath = path.resolve(__dirname, '../public/sitemap.xml');
        if (fs.existsSync(sitemapPath)) {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', ...SECURITY_HEADERS });
          res.end(fs.readFileSync(sitemapPath, 'utf8'));
          return;
        }
      }

      if (req.method === 'GET' && url.pathname.startsWith('/yasal/')) {
        const slug = url.pathname.slice('/yasal/'.length).replace(/\/+$/, '');
        const doc = getLegalDocument(slug);
        if (!doc) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
          res.end('<!DOCTYPE html><html lang="tr"><body style="background:#0a0d12;color:#f1f5f9;font-family:sans-serif;padding:40px;text-align:center;"><h2>Yasal Belge Bulunamadı</h2><p>İstenen sayfa mevcut değil. <a href="/" style="color:#5eead4;">Ana sayfaya dön</a></p></body></html>');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
        res.end(renderLegalPageHtml(doc));
        return;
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
            res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400', ...SECURITY_HEADERS });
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
          db: {
            ...getDatabaseConfig(),
            pgConnected: pgState.connected,
            pgLastSavedAt: pgState.lastSavedAt,
            pgError: pgState.lastError
          },
          securityMode: {
            requireAuth,
            strictSecurity,
            turnstileEnabled: Boolean(turnstileSecret),
            adSsvEnabled: Boolean(adSsvSecret)
          },
          integrations: {
            bitlabs: Boolean(bitlabsSecret),
            cpx: Boolean(cpxSecret),
            torox: Boolean(toroxSecret),
            sportsLiveApi: Boolean(sportsApiKey || sportsFeedUrl),
            turnstileClient: Boolean(turnstileSiteKey)
          }
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/config/public') {
        return sendJson(res, 200, {
          ok: true,
          kpMode: process.env.KP_MODE || 'virtual',
          requireAuth,
          strictSecurity,
          turnstileEnabled: Boolean(turnstileSecret),
          turnstileSiteKey: turnstileSiteKey || '',
          adSsvEnabled: Boolean(adSsvSecret),
          sportsFeedMode: (sportsApiKey || sportsFeedUrl) ? 'live_api' : 'seed_fallback',
          zeroThirdPartyLogos: true
        }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/register') {
        const { json } = await readJsonBody(req);
        const turn = await verifyTurnstileToken({
          token: json.turnstileToken || '',
          ipAddress: clientIp,
          secret: turnstileSecret,
          fetchImpl: turnstileFetch
        });
        if (!turn.ok) return sendJson(res, 403, { ok: false, reason: turn.reason }, {}, req);
        const result = registerAccount(store, {
          email: json.email,
          username: json.username,
          password: json.password,
          deviceFingerprint: json.deviceFingerprint || deviceFpHeader,
          ipAddress: clientIp,
          turnstileVerified: !turn.skipped,
          secret: jwtSecret
        });
        if (result.ok) {
          trackDeviceAndIp(store, { userId: result.user.id, deviceFingerprint: json.deviceFingerprint || deviceFpHeader, ipAddress: clientIp });
          persist();
        }
        return sendJson(res, result.ok ? 200 : (result.statusCode || 400), result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/login') {
        const { json } = await readJsonBody(req);
        const result = loginAccount(store, {
          email: json.email,
          password: json.password,
          secret: jwtSecret
        });
        if (result.ok) {
          trackDeviceAndIp(store, { userId: result.user.id, deviceFingerprint: json.deviceFingerprint || deviceFpHeader, ipAddress: clientIp });
          persist();
        }
        return sendJson(res, result.ok ? 200 : (result.statusCode || 401), result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/sso/bilemezsinki') {
        const { json } = await readJsonBody(req);
        const result = loginWithBilemezsinkiSso(store, {
          externalUserId: json.externalUserId,
          username: json.username,
          email: json.email,
          timestamp: json.timestamp,
          signature: json.signature,
          ssoSecret,
          jwtSecret
        });
        if (result.ok) {
          trackDeviceAndIp(store, { userId: result.user.id, deviceFingerprint: json.deviceFingerprint || deviceFpHeader, ipAddress: clientIp });
          persist();
        }
        return sendJson(res, result.ok ? 200 : (result.statusCode || 401), result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
        const tok = getBearerToken(req);
        const result = revokeSessionToken(store, tok, jwtSecret);
        persist();
        return sendJson(res, 200, result, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/auth/me') {
        const token = getBearerToken(req);
        if (!token) return sendJson(res, 401, { ok: false, reason: 'Oturum anahtarı eksik.' }, {}, req);
        const check = verifySessionToken(store, token, jwtSecret);
        if (!check.ok) return sendJson(res, check.banned ? 403 : 401, { ok: false, reason: check.reason }, {}, req);
        const user = store.users.get(check.userId);
        return sendJson(res, 200, {
          ok: true,
          user: user ? {
            id: user.id,
            username: user.username,
            email: user.email || null,
            chPoints: user.chPoints,
            usdtAvailable: user.usdtAvailable,
            usdtPending: user.usdtPending,
            kycStatus: user.kycStatus,
            authVerified: Boolean(user.authVerified),
            ssoProvider: user.ssoProvider || null
          } : null,
          trust: evaluateUserTrustScore(store, check.userId)
        }, {}, req);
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
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = convertVirtualKpToCh(store, { ...json, userId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/user/quotas') {
        const actor = resolveActor(req, url.searchParams.get('userId') || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        return sendJson(res, 200, { ok: true, quotas: getUserQuotaStatus(store, actor.userId) }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/spin-wheel') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const adProof = verifyRewardedAdProof(store, { proofToken: json.adProofToken, userId: actor.userId, action: 'spin_wheel', secret: adSsvSecret });
        if (!adProof.ok) return sendJson(res, 403, { ok: false, reason: adProof.reason }, {}, req);
        const q = consumeDailyQuota(store, { userId: actor.userId, action: 'wheel' });
        if (!q.ok) return sendJson(res, 429, q, {}, req);
        const result = spinDailyWheel(store, { ...json, userId: actor.userId });
        persist();
        return sendJson(res, 200, { ...result, quota: q, treasury: getTreasurySummary(store) }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/watch-video') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const adProof = verifyRewardedAdProof(store, { proofToken: json.adProofToken, userId: actor.userId, action: 'watch_video', secret: adSsvSecret });
        if (!adProof.ok) return sendJson(res, 403, { ok: false, reason: adProof.reason }, {}, req);
        const userId = actor.userId;
        const q = consumeDailyQuota(store, { userId, action: 'video' });
        if (!q.ok) return sendJson(res, 429, q, {}, req);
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
        return sendJson(res, 200, { ok: true, gainedCh: 3, gainedGp: 15, quota: q, revenue: rev, treasury: getTreasurySummary(store) }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/streak-freeze') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const adProof = verifyRewardedAdProof(store, { proofToken: json.adProofToken, userId: actor.userId, action: 'streak_freeze', secret: adSsvSecret });
        if (!adProof.ok) return sendJson(res, 403, { ok: false, reason: adProof.reason }, {}, req);
        const q = consumeDailyQuota(store, { userId: actor.userId, action: 'streak' });
        if (!q.ok) return sendJson(res, 429, q, {}, req);
        const result = activateStreakFreeze(store, { ...json, userId: actor.userId });
        persist();
        return sendJson(res, 200, { ...result, quota: q, treasury: getTreasurySummary(store) }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/referral') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.partnerId || json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const ac = validateReferralAntiCheat(store, {
          partnerId: actor.userId,
          referredUserId: json.referredUserId,
          partnerIp: json.partnerIp || clientIp,
          referredIp: json.referredIp || '',
          partnerDevice: json.partnerDevice || deviceFpHeader,
          referredDevice: json.referredDevice || ''
        });
        if (!ac.ok) return sendJson(res, ac.statusCode || 403, { ok: false, reason: ac.reason }, {}, req);
        const result = registerPartnerReferral(store, { ...json, partnerId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/coupons/play') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const userId = actor.userId;
        const existingUser = store.users.get(userId);
        const eventId = json.eventId || `cpn_${Date.now()}_${Math.random()}`;
        const clampedOdds = Math.min(50.0, Math.max(1.05, Number(json.totalOdds) || 2.0));
        const clampedSelections = Math.min(15, Math.max(1, Math.floor(Number(json.selectionCount) || 1)));
        const won = (!strictSecurity && typeof json.forceWin === 'boolean') ? json.forceWin : Math.random() > 0.45;
        const result = processCouponSettledEvent(store, {
          eventId,
          userId,
          username: existingUser?.username || 'Sen (Oyuncu)',
          status: won ? 'WON' : 'LOST',
          totalOdds: clampedOdds,
          selectionCount: clampedSelections,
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
            totalOdds: clampedOdds,
            selectionCount: clampedSelections,
            selections: json.selections,
            shieldedByVideo: Boolean(json.shieldedByVideo),
            gainedPower: result.gainedPower,
            gainedCh: result.effectiveStatus === 'WON' ? Math.min(15, Math.max(2, Math.round(clampedOdds * 3))) : 0
          });
        }
        persist();
        return sendJson(res, 200, { ok: true, ...result, coupon, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'GET' && url.pathname === '/api/sponsors/media-kit') {
        return sendJson(res, 200, { ok: true, mediaKit: getPublicMediaKit(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/sponsors/campaigns') {
        if (strictSecurity && !isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Bu işlem yalnızca sunucu/admin yetkisiyle yapılabilir.' }, {}, req);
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
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = claimDailyQuestBonus(store, actor.userId);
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
        const actor = resolveActor(req, url.searchParams.get('userId') || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        return sendJson(res, 200, getUserProfile(store, actor.userId), {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/user/profile') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = updateUserProfile(store, { ...json, userId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/tournaments/active') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getTournamentOverview(store, uid));
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/join') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = joinTournament(store, { userId: actor.userId });
        persist();
        return sendJson(res, 200, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/pick') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = submitDerbyPick(store, { ...json, userId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/invite') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const ac = validateReferralAntiCheat(store, {
          partnerId: actor.userId,
          referredUserId: json.invitedHandle || `tref_check_${Date.now()}`,
          partnerIp: json.partnerIp || clientIp,
          referredIp: json.referredIp || '',
          partnerDevice: json.partnerDevice || deviceFpHeader,
          referredDevice: json.referredDevice || ''
        });
        if (!ac.ok) return sendJson(res, ac.statusCode || 403, { ok: false, reason: ac.reason }, {}, req);
        const result = claimTournamentInviteBoost(store, { ...json, userId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'POST' && url.pathname === '/api/tournaments/sponsor-bonus') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = claimSponsoredTournamentBonus(store, { ...json, userId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, { ...result, treasury: getTreasurySummary(store) });
      }

      if (req.method === 'GET' && url.pathname === '/api/bulletin') {
        const uid = url.searchParams.get('userId') || 'u_demo';
        const category = url.searchParams.get('category') || 'Tümü';
        const q = url.searchParams.get('q') || '';
        const sort = url.searchParams.get('sort') || 'popular';
        let eventsOverride = null;
        let feedSource = 'seed_fallback';
        if (sportsApiKey || sportsFeedUrl) {
          const live = await fetchLiveSportsBulletin({
            apiKey: sportsApiKey,
            feedUrl: sportsFeedUrl,
            fetchImpl: sportsFetch
          });
          eventsOverride = live.events;
          feedSource = live.source;
        }
        return sendJson(res, 200, getBulletinFeed(store, { userId: uid, category, q, sort, eventsOverride, feedSource }));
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
        if (strictSecurity && !isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Bu işlem yalnızca sunucu/admin yetkisiyle yapılabilir.' }, {}, req);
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
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = claimPartnerCommission(store, { userId: actor.userId });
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
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', ...SECURITY_HEADERS });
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
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = verifyUserKyc(store, { ...json, userId: actor.userId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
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

      if (req.method === 'GET' && url.pathname === '/api/postback/bitlabs') {
        const proto = req.headers['x-forwarded-proto'] || 'http';
        const fullUrl = `${proto}://${req.headers.host || 'localhost'}${req.url || ''}`;
        const result = processBitlabsGetPostback(store, {
          searchParams: url.searchParams,
          fullUrl,
          bitlabsSecret,
          internalOfferwallSecret: offerwallSecret
        });
        if (result.ok) persist();
        return sendJson(res, result.statusCode || 200, result, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/postback/cpx') {
        const result = processCpxGetPostback(store, {
          searchParams: url.searchParams,
          cpxSecret,
          internalOfferwallSecret: offerwallSecret
        });
        if (result.ok) persist();
        return sendJson(res, result.statusCode || 200, result, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/postback/torox') {
        const result = processToroxGetPostback(store, {
          searchParams: url.searchParams,
          toroxSecret,
          internalOfferwallSecret: offerwallSecret
        });
        if (result.ok) persist();
        return sendJson(res, result.statusCode || 200, result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/rounds/play') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const lock = lockCryptoRoundSlot(store, { userId: actor.userId, symbol: json.symbol || 'BTC', fast: json.fast === true });
        if (!lock.ok) return sendJson(res, lock.statusCode || 429, lock, {}, req);
        const result = playAndSettleCryptoRound(store, { ...json, userId: actor.userId, fast: json.fast === true });
        persist();
        return sendJson(res, 200, { ...result, roundLock: lock, treasury: getTreasurySummary(store) }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/copy-coupon') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = copyProCoupon(store, { ...json, userId: actor.userId });
        return sendJson(res, result.ok === false ? 400 : 200, { ...result, treasury: getTreasurySummary(store) }, {}, req);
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
        if (strictSecurity && !isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Bu işlem yalnızca sunucu/admin yetkisiyle yapılabilir.' }, {}, req);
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
        if (strictSecurity && !isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Bu işlem yalnızca sunucu/admin yetkisiyle yapılabilir.' }, {}, req);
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
        const actor = requireUserActor(req, json.userId);
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const turn = await verifyTurnstileToken({
          token: json.turnstileToken || '',
          ipAddress: clientIp,
          secret: turnstileSecret,
          fetchImpl: turnstileFetch
        });
        if (!turn.ok) return sendJson(res, 403, { ok: false, reason: turn.reason }, {}, req);
        if (strictSecurity && evaluateUserTrustScore(store, actor.userId).score < 40) {
          return sendJson(res, 403, { ok: false, reason: 'Güven skoru yetersiz (çoklu hesap / bot koruması).' }, {}, req);
        }
        const user = store.users.get(actor.userId);
        if (requireKycForWithdraw && (!user || user.kycStatus !== 'VERIFIED')) {
          return sendJson(res, 403, { ok: false, reason: 'Sırbistan AML/CFT uyumu gereği çekim öncesi +18 KYC doğrulaması zorunludur.' }, {}, req);
        }
        const risk = evaluateAmlRisk(store, {
          userId: actor.userId,
          amountUsd: json.amountUsd,
          deviceFingerprint: json.deviceFingerprint || deviceFpHeader,
          ipAddress: clientIp
        });
        if (!risk.allowed) {
          return sendJson(res, 403, { ok: false, reason: 'İşlem AML/çoklu hesap incelemesine alındı.', amlFlag: risk.flag }, {}, req);
        }
        const result = requestLicensedPayout(store, { ...json, userId: actor.userId });
        if (result.ok) {
          appendAuditLog(store, {
            eventType: 'LICENSED_PAYOUT_QUEUED',
            actorId: actor.userId,
            payload: result.withdrawal
          });
          persist();
        }
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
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
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const turn = await verifyTurnstileToken({
          token: json.turnstileToken || '',
          ipAddress: clientIp,
          secret: turnstileSecret,
          fetchImpl: turnstileFetch
        });
        if (!turn.ok) return sendJson(res, 403, { ok: false, reason: turn.reason }, {}, req);
        const rewardMeta = getRewardById(json.rewardId);
        const isZeroCostBurn = rewardMeta && (rewardMeta.category === 'giveaway' || rewardMeta.category === 'cosmetic');
        if (strictSecurity && !isZeroCostBurn && evaluateUserTrustScore(store, actor.userId).score < 40) {
          return sendJson(res, 403, { ok: false, reason: 'Güven skoru yetersiz (çoklu hesap / bot koruması).' }, {}, req);
        }
        const result = redeemCatalogReward(store, { ...json, userId: actor.userId });
        if (result.ok) {
          const auditPayload = { ...result.redemption };
          delete auditPayload.deliveredCode;
          appendAuditLog(store, {
            eventType: 'SHOP_REWARD_REDEEMED',
            actorId: actor.userId,
            payload: auditPayload
          });
          persist();
        }
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/user/cosmetics/equip') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const result = equipUserCosmetic(store, { userId: actor.userId, rewardId: json.rewardId });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/geo/profile') {
        const country = url.searchParams.get('country') || req.headers['cf-ipcountry'] || 'TR';
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, {
          ok: true,
          profile: resolveGeoProfile(country),
          ...getGeoSortedCpaOffers(store, { country, userId: uid })
        }, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/cpa/offers') {
        const country = url.searchParams.get('country') || req.headers['cf-ipcountry'] || 'TR';
        const uid = url.searchParams.get('userId') || 'u_demo';
        return sendJson(res, 200, getGeoSortedCpaOffers(store, { country, userId: uid }), {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/cpa/click') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        const country = json.country || req.headers['cf-ipcountry'] || 'TR';
        const result = createCpaOutboundClick(store, { userId: actor.userId, offerId: json.offerId, country });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : (result.statusCode || 400), result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/postback/cpa') {
        const { raw, json } = await readJsonBody(req);
        const sig = req.headers['x-cpa-signature'];
        const result = processCpaConversionPostback(store, {
          rawBody: raw,
          signature: sig,
          secret: cpaSecret,
          payload: json
        });
        if (result.ok) persist();
        return sendJson(res, result.statusCode || 200, result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/unlock-signal') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        if (adSsvSecret) {
          const adCheck = verifyRewardedAdProof(store, {
            proofToken: json.adProofToken || json.adProof || json.proofToken || '',
            userId: actor.userId,
            action: 'unlock_signal',
            secret: adSsvSecret
          });
          if (!adCheck.ok) return sendJson(res, 403, adCheck, {}, req);
        }
        const q = consumeDailyQuota(store, { userId: actor.userId, action: 'video' });
        if (!q.ok) return sendJson(res, 429, q, {}, req);
        const result = unlockCryptoSignalByVideo(store, {
          eventId: json.eventId,
          userId: actor.userId,
          symbol: json.symbol || 'BTC'
        });
        persist();
        return sendJson(res, 200, { ...result, quota: q, treasury: getTreasurySummary(store) }, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/growth/video-raffle') {
        const { json } = await readJsonBody(req);
        const actor = requireUserActor(req, json.userId || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        if (adSsvSecret) {
          const adCheck = verifyRewardedAdProof(store, {
            proofToken: json.adProofToken || json.adProof || json.proofToken || '',
            userId: actor.userId,
            action: 'video_raffle',
            secret: adSsvSecret
          });
          if (!adCheck.ok) return sendJson(res, 403, adCheck, {}, req);
        }
        const q = consumeDailyQuota(store, { userId: actor.userId, action: 'video' });
        if (!q.ok) return sendJson(res, 429, q, {}, req);
        const result = claimVideoRaffleTicket(store, {
          eventId: json.eventId,
          userId: actor.userId
        });
        persist();
        return sendJson(res, 200, { ...result, quota: q, treasury: getTreasurySummary(store) }, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/sponsors/public-report') {
        const token = url.searchParams.get('token') || '';
        const found = getSponsorReportByToken(store, token);
        return sendJson(res, found.ok ? 200 : 404, found, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/legal') {
        return sendJson(res, 200, { ok: true, documents: listLegalDocuments() }, {}, req);
      }

      if (req.method === 'GET' && url.pathname.startsWith('/api/legal/')) {
        const slug = url.pathname.slice('/api/legal/'.length).replace(/\/+$/, '');
        const doc = getLegalDocument(slug);
        if (!doc) return sendJson(res, 404, { ok: false, reason: 'Yasal belge bulunamadı.' }, {}, req);
        return sendJson(res, 200, { ok: true, document: doc }, {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/user/holds') {
        const actor = resolveActor(req, url.searchParams.get('userId') || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        return sendJson(res, 200, getUserHoldsOverview(store, actor.userId), {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/user/codes') {
        const actor = resolveActor(req, url.searchParams.get('userId') || 'u_demo');
        if (!actor.ok) return sendJson(res, actor.statusCode, actor, {}, req);
        return sendJson(res, 200, getUserDeliveredCodes(store, actor.userId), {}, req);
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/security') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' }, {}, req);
        return sendJson(res, 200, getAdminSecurityOverview(store), {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/admin/security/ban') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' }, {}, req);
        const { json } = await readJsonBody(req);
        const result = setUserBanStatus(store, { userId: json.userId, banned: json.banned, reason: json.reason });
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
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
        const { json } = await readJsonBody(req, 5 * 1024 * 1024);
        const result = importEpinCodes(store, json);
        if (result.ok) persist();
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/bridge/status') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' }, {}, req);
        const proto = req.headers['x-forwarded-proto'] || 'http';
        const baseUrl = req.headers.host ? `${proto}://${req.headers.host}` : '';
        return sendJson(res, 200, getBridgeStatus(store, { baseUrl }), {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/admin/bridge/import-users') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' }, {}, req);
        const { json } = await readJsonBody(req, 5 * 1024 * 1024);
        const result = importLegacyUsers(store, json);
        if (result.ok && !json.dryRun) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
      }

      if (req.method === 'POST' && url.pathname === '/api/admin/bridge/import-coupons') {
        if (!isAdminRequest(req)) return sendJson(res, 401, { ok: false, reason: 'Admin yetkisi gereklidir.' }, {}, req);
        const { json } = await readJsonBody(req, 5 * 1024 * 1024);
        const result = importLegacyCoupons(store, json);
        if (result.ok && !json.dryRun) persist();
        return sendJson(res, result.ok ? 200 : 400, result, {}, req);
      }

      return sendJson(res, 404, { ok: false, reason: 'Uç nokta bulunamadı.' });
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, reason: err.message || 'İstek hatası.' }, {}, req);
    }
  });

  server.initPgPersistence = async (adapterOverride = null) => {
    if (adapterOverride) {
      pgState.adapter = adapterOverride;
    } else if (!pgState.adapter && process.env.DATABASE_URL) {
      const conn = await connectPgPool(process.env.DATABASE_URL);
      if (!conn.connected) {
        pgState.connected = false;
        pgState.lastError = conn.reason;
        return { ok: false, connected: false, reason: conn.reason };
      }
      pgState.adapter = createPgSnapshotAdapter({ client: conn.pool });
    }

    if (!pgState.adapter) {
      return { ok: true, connected: false, reason: 'PostgreSQL adaptörü tanımlı değil; yerel mod aktif.' };
    }

    try {
      await pgState.adapter.ensureSchema();
      const snap = await pgState.adapter.loadSnapshot();
      const hydrated = snap ? hydrateStoreState(store, snap) : false;
      pgState.connected = true;
      pgState.lastError = null;
      return { ok: true, connected: true, hydrated };
    } catch (err) {
      pgState.connected = false;
      pgState.lastError = err.message || String(err);
      return { ok: false, connected: false, reason: pgState.lastError };
    }
  };

  server.flushPersistence = async () => {
    await pgState.saveChain;
  };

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
  await server.initPgPersistence();
  server.listen(port, () => {
    console.log(`Bilemezsinki 2.0 API hazır: http://localhost:${port} (10 dk otomatik blok zamanlayıcısı aktif)`);
  });
  const shutdown = () => {
    server.flushPersistence().finally(() => {
      server.close(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
