import { addPowerLedger, addUsdtLedger, ensureUser } from '../db/store.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';
import { appendAuditLog } from './auditAndComplianceService.js';
import { resolvePartnerTier } from './partnerService.js';

export const KP_PER_USD = 100;       // 100 KP = $1.00 sanal referans deger
export const CH_PER_KP = 10;         // 1 KP -> 10 CH (1.000 CH = $1 baz; E-Pinler 1.250 CH/$1 -> arbitraj 0)

/**
 * Sanal KP -> CH cevrimi (su an %100 sanal; ileride on-chain tokena acilabilir).
 */
export function convertVirtualKpToCh(store, { userId, kpAmount }) {
  const user = ensureUser(store, userId);
  const kp = Number(kpAmount);
  if (!Number.isFinite(kp) || kp <= 0) {
    return { ok: false, reason: 'Geçerli bir KP tutarı girilmelidir.' };
  }

  const usdEquivalent = Number((kp / KP_PER_USD).toFixed(6));
  if (user.usdtAvailable < usdEquivalent) {
    return { ok: false, reason: `Yetersiz KP bakiyesi (Mevcut: ${Math.floor(user.usdtAvailable * KP_PER_USD)} KP).` };
  }

  addUsdtLedger(store, {
    userId,
    deltaAvailable: -usdEquivalent,
    reason: 'virtual_kp_to_ch_conversion',
    refId: `kp2ch_${Date.now()}`
  });

  const gainedCh = Math.round(kp * CH_PER_KP);
  user.chPoints += gainedCh;
  user.lastActiveAt = new Date().toISOString();

  appendAuditLog(store, {
    eventType: 'VIRTUAL_KP_CONVERTED_TO_CH',
    actorId: userId,
    payload: { kpBurned: kp, gainedCh }
  });

  return {
    ok: true,
    kpBurned: kp,
    gainedCh,
    remainingKp: Math.floor(user.usdtAvailable * KP_PER_USD),
    newChPoints: user.chPoints
  };
}

/**
 * Gunluk Cark (Odullu video ile doner -> kasaya nakit gelir, oyuncuya CH / Overclock, nakit maliyet $0)
 */
export function spinDailyWheel(store, { eventId, userId }) {
  if (eventId && store.processedEvents.has(eventId)) {
    return { duplicate: true, eventId };
  }
  const user = ensureUser(store, userId);
  user.lastActiveAt = new Date().toISOString();

  const rev = recordExternalRevenue(store, {
    eventId: `${eventId || Date.now()}_wheel_ad`,
    channel: 'rewarded_video',
    grossUsd: 0.015,
    userId,
    note: 'daily_wheel_spin'
  });

  if (eventId) store.processedEvents.add(eventId);

  const prizes = [
    { type: 'CH', amount: 2, label: '+2 CH' },
    { type: 'CH', amount: 4, label: '+4 CH' },
    { type: 'OC', amount: 5, label: '+%5 Overclock' },
    { type: 'GP', amount: 40, label: '+40 GP' }
  ];
  const prize = prizes[store.ledgers.revenue.length % prizes.length];

  if (prize.type === 'CH') user.chPoints += prize.amount;
  if (prize.type === 'OC') user.overclockPct = Math.min(50, (user.overclockPct || 0) + prize.amount);
  if (prize.type === 'GP') addPowerLedger(store, { userId, delta: prize.amount, reason: 'daily_wheel', refId: eventId });

  return { ok: true, prize, revenue: rev };
}

/**
 * Seri Kurtarma Kalkani (Odullu video ile gunluk giris serisini korur)
 */
export function activateStreakFreeze(store, { eventId, userId }) {
  if (eventId && store.processedEvents.has(eventId)) {
    return { duplicate: true, eventId };
  }
  const user = ensureUser(store, userId);
  user.lastActiveAt = new Date().toISOString();

  const rev = recordExternalRevenue(store, {
    eventId: `${eventId || Date.now()}_streak_ad`,
    channel: 'rewarded_video',
    grossUsd: 0.015,
    userId,
    note: 'streak_freeze'
  });

  if (eventId) store.processedEvents.add(eventId);
  user.streakDays += 1;

  return { ok: true, newStreakDays: user.streakDays, revenue: rev };
}

/**
 * Referans & Partner Takibi (Kademeli %3 -> %5 -> %7 partner payi, yalnizca %7.5 fondan)
 */
export function registerPartnerReferral(store, { partnerId, referredUserId }) {
  if (!store.referrals) store.referrals = [];
  if (partnerId === referredUserId) {
    return { ok: false, reason: 'Kullanıcı kendini davet edemez.' };
  }
  const already = store.referrals.find(r => r.referredUserId === referredUserId);
  if (already) return { ok: false, reason: 'Bu kullanıcı zaten bir referansa bağlı.' };

  const partner = ensureUser(store, partnerId);
  ensureUser(store, referredUserId);
  partner.referrals = (partner.referrals || 0) + 1;
  addPowerLedger(store, { userId: partnerId, delta: 80, reason: 'partner_referral_signup', refId: referredUserId });

  const tier = resolvePartnerTier(partner.referrals);
  const link = { partnerId, referredUserId, revSharePct: tier.sharePct, createdAt: new Date().toISOString() };
  store.referrals.push(link);
  return { ok: true, link, partnerTotalReferrals: partner.referrals };
}

/**
 * Haftalik Klan Savasi Siralamasi (Pazartesi 00:00 Istanbul saati dongusu)
 * bilemezsinki.com adalet formulu: Takim Puani = Toplam Katki / Sezon Basindaki Kadro Sayisi
 */
export function getClanWarStandings(store) {
  const clans = [
    { id: 'c_ana', name: 'Anatolian Nodes', rosterSizeAtStart: 14, members: 14, weeklyPower: 18420, bonusPoolKp: 5000 },
    { id: 'c_fgs', name: 'ForgeSquad TR', rosterSizeAtStart: 10, members: 11, weeklyPower: 14950, bonusPoolKp: 3000 },
    { id: 'c_cyb', name: 'CyberHash', rosterSizeAtStart: 8, members: 9, weeklyPower: 12160, bonusPoolKp: 1500 }
  ];
  const me = store.users.get('u_demo');
  if (me) clans[1].weeklyPower += me.basePower;

  const scored = clans.map(c => ({
    ...c,
    fairTeamScore: Number((c.weeklyPower / Math.max(1, c.rosterSizeAtStart)).toFixed(2)),
    cycleRule: 'Pazartesi 00:00 (UTC+3)'
  }));

  scored.sort((a, b) => b.fairTeamScore - a.fairTeamScore);
  return scored.map((c, idx) => ({ ...c, rank: idx + 1 }));
}

/**
 * Dogal Odullu Video Noktasi #1: Kripto Teknik Sinyal Kilidini 15 dk ac ($0 CH maliyeti, %65 net kasa kari).
 */
export function unlockCryptoSignalByVideo(store, {
  eventId,
  userId,
  symbol = 'BTC',
  adRevenueUsd = 0.015
}) {
  const user = ensureUser(store, userId);
  const evKey = eventId || `vid_sig_${userId}_${Date.now()}`;
  const rev = recordExternalRevenue(store, {
    eventId: evKey,
    channel: 'rewarded_video',
    grossUsd: adRevenueUsd,
    note: `signal_unlock:${symbol}`
  });
  if (rev.duplicate) return { ok: true, duplicate: true, signalUnlockedUntil: user.signalUnlockedUntil || 0 };

  const unlockedUntil = Date.now() + 15 * 60 * 1000;
  user.signalUnlockedUntil = unlockedUntil;
  user.lastActiveAt = new Date().toISOString();

  appendAuditLog(store, {
    eventType: 'VIDEO_SIGNAL_UNLOCKED',
    actorId: userId,
    payload: { symbol, unlockedUntil, houseProfitUsd: rev.record.houseProfitPart }
  });

  return {
    ok: true,
    symbol,
    signalUnlockedUntil: unlockedUntil,
    revenueSplit: rev.record
  };
}

/**
 * Dogal Odullu Video Noktasi #2: +1 Ucretsiz Cekilis Bileti ($0 ek odul maliyeti, %65 net kasa kari).
 */
export function claimVideoRaffleTicket(store, {
  eventId,
  userId,
  adRevenueUsd = 0.015
}) {
  const user = ensureUser(store, userId);
  const evKey = eventId || `vid_raf_${userId}_${Date.now()}`;
  const rev = recordExternalRevenue(store, {
    eventId: evKey,
    channel: 'rewarded_video',
    grossUsd: adRevenueUsd,
    note: 'video_raffle_ticket'
  });
  if (rev.duplicate) return { ok: true, duplicate: true };

  user.lastActiveAt = new Date().toISOString();
  const ticket = {
    id: `vtkt_${store.ledgers.withdrawals.length + 1}`,
    ts: new Date().toISOString(),
    userId,
    rewardId: 'raffle_ticket_video',
    title: 'Ücretsiz Video Çekiliş Bileti',
    burnedCh: 0,
    supplierCostUsd: 0,
    status: 'ISSUED_VIDEO_RAFFLE_TICKET'
  };
  store.ledgers.withdrawals.unshift(ticket);

  appendAuditLog(store, {
    eventType: 'VIDEO_RAFFLE_TICKET_ISSUED',
    actorId: userId,
    payload: { ticketId: ticket.id, houseProfitUsd: rev.record.houseProfitPart }
  });

  return {
    ok: true,
    ticket,
    revenueSplit: rev.record
  };
}
