import { addPowerLedger, ensureUser } from '../db/store.js';
import { recordExternalRevenue } from './revenueAndBlockService.js';
import { registerPartnerReferral } from './growthService.js';

function getPrizeLabelForRank(rank) {
  if (rank === 1) return '1.500 CH + 400 KP';
  if (rank === 2) return '1.000 CH + 250 KP';
  if (rank === 3) return '750 CH + 150 KP';
  if (rank <= 10) return '250 CH + 50 KP';
  return 'Katılım +GP';
}

function createDefaultTournament() {
  const nowIso = new Date().toISOString();
  return {
    id: 't_weekly_derby',
    title: 'Haftalık Büyük Derbi & Kripto Turnuvası',
    subtitle: 'Ücretsiz katıl, derbi tahminleriyle turnuva puanı (TP) topla, sponsorlu havuzdan CH & Sanal KP kazan.',
    entryFeeLabel: 'Ücretsiz (0 TL)',
    prizeSummary: '5.000 CH + 1.500 Sanal KP + Dijital Kodlar',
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
      rewardCh: 25,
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
  };
}

export function ensureTournament(store) {
  if (!store.tournament || !Array.isArray(store.tournament.derbies)) {
    store.tournament = createDefaultTournament();
  }
  if (!Array.isArray(store.tournament.participants)) store.tournament.participants = [];
  if (!store.tournament.userPicks || typeof store.tournament.userPicks !== 'object') store.tournament.userPicks = {};
  if (!store.tournament.sponsorClaims || typeof store.tournament.sponsorClaims !== 'object') store.tournament.sponsorClaims = {};
  return store.tournament;
}

function ensureParticipant(tournament, store, userId) {
  const user = ensureUser(store, userId);
  let participant = tournament.participants.find(p => p.userId === userId);
  let created = false;
  if (!participant) {
    participant = {
      userId,
      username: user.username,
      points: 0,
      picksCount: 0,
      invitesCount: 0,
      joinedAt: new Date().toISOString()
    };
    tournament.participants.push(participant);
    created = true;
  } else if (user.username && participant.username !== user.username) {
    participant.username = user.username;
  }
  return { participant, user, created };
}

/**
 * Turnuva genel görünümü, geri sayımlı derbiler, sponsor sorusu ve canlı sıralama.
 */
export function getTournamentOverview(store, userId = 'u_demo') {
  const t = ensureTournament(store);
  const currentUser = store.users.get(userId);

  const sorted = [...t.participants]
    .map(p => ({
      ...p,
      username: (p.userId === userId && currentUser?.username) ? currentUser.username : p.username
    }))
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.picksCount !== a.picksCount) return b.picksCount - a.picksCount;
      return b.invitesCount - a.invitesCount;
    });

  const leaderboard = sorted.map((p, idx) => ({
    rank: idx + 1,
    userId: p.userId,
    username: p.username,
    points: p.points,
    picksCount: p.picksCount,
    invitesCount: p.invitesCount,
    prizeLabel: getPrizeLabelForRank(idx + 1),
    isMe: p.userId === userId
  }));

  const myEntry = leaderboard.find(row => row.isMe) || null;
  const derbies = t.derbies.map(d => {
    const totalVotes = d.options.reduce((sum, o) => sum + (Number(o.votes) || 0), 0);
    const pickRecord = t.userPicks[`${userId}:${d.id}`] || null;
    return {
      id: d.id,
      league: d.league,
      title: d.title,
      closesAt: d.closesAt,
      basePoints: d.basePoints,
      totalVotes,
      userPick: pickRecord,
      options: d.options.map(o => ({
        key: o.key,
        odds: o.odds,
        votes: Number(o.votes) || 0,
        votePct: totalVotes > 0 ? Math.round(((Number(o.votes) || 0) / totalVotes) * 100) : 0
      }))
    };
  });

  const sponsorClaim = t.sponsorClaims[userId] || null;

  return {
    ok: true,
    tournament: {
      id: t.id,
      title: t.title,
      subtitle: t.subtitle,
      entryFeeLabel: t.entryFeeLabel,
      prizeSummary: t.prizeSummary,
      sponsorSlotLabel: t.sponsorSlotLabel,
      endsAt: t.endsAt,
      participantCount: leaderboard.length,
      joined: Boolean(myEntry),
      myRank: myEntry ? myEntry.rank : null,
      myPoints: myEntry ? myEntry.points : 0,
      myPicksCount: myEntry ? myEntry.picksCount : 0,
      myInvitesCount: myEntry ? myEntry.invitesCount : 0,
      sponsorQuestion: t.sponsorQuestion,
      sponsorQuestionClaimed: Boolean(sponsorClaim),
      sponsorClaim,
      derbies,
      leaderboard
    }
  };
}

/**
 * Haftalık ücretsiz turnuvaya katılım (+25 GP tek seferlik).
 */
export function joinTournament(store, { userId = 'u_demo' } = {}) {
  const t = ensureTournament(store);
  const { user, created } = ensureParticipant(t, store, userId);

  if (!created) {
    return {
      ok: true,
      alreadyJoined: true,
      gainedPower: 0,
      overview: getTournamentOverview(store, userId).tournament
    };
  }

  addPowerLedger(store, {
    userId,
    delta: 25,
    reason: 'tournament_join',
    refId: t.id
  });
  user.lastActiveAt = new Date().toISOString();

  return {
    ok: true,
    alreadyJoined: false,
    gainedPower: 25,
    overview: getTournamentOverview(store, userId).tournament
  };
}

/**
 * Derbi maçı tahmini gönderme; isteğe bağlı 2x Video Boost ile %50 net kâr ($0.03 rewarded_video).
 */
export function submitDerbyPick(store, {
  eventId,
  userId = 'u_demo',
  derbyId,
  pick,
  use2xVideoBoost = false
} = {}) {
  const t = ensureTournament(store);
  const derby = t.derbies.find(d => d.id === derbyId);
  if (!derby) {
    return { ok: false, reason: 'Geçerli bir derbi maçı bulunamadı.' };
  }
  const opt = derby.options.find(o => o.key === pick);
  if (!opt) {
    return { ok: false, reason: 'Geçerli bir tahmin seçeneği seçmelisin.' };
  }

  const pickKey = `${userId}:${derbyId}`;
  if (t.userPicks[pickKey]) {
    return { ok: false, reason: 'Bu derbi maçı için tahminini zaten gönderdin.' };
  }

  const { participant, user, created } = ensureParticipant(t, store, userId);
  const joinBonusGp = created ? 25 : 0;

  let revenueTriggered = null;
  if (use2xVideoBoost) {
    revenueTriggered = recordExternalRevenue(store, {
      eventId: `${eventId || Date.now()}_${userId}_derby2x`,
      channel: 'rewarded_video',
      grossUsd: 0.03,
      userId,
      note: `derby_2x_${derbyId}`
    });
  }

  const pointsEarned = use2xVideoBoost ? derby.basePoints * 2 : derby.basePoints;
  const gainedPower = (use2xVideoBoost ? 60 : 30) + joinBonusGp;
  const gainedCh = 15;

  addPowerLedger(store, {
    userId,
    delta: gainedPower,
    reason: `tournament_pick_${derbyId}`,
    refId: eventId || derbyId
  });
  user.chPoints += gainedCh;
  user.lastActiveAt = new Date().toISOString();

  opt.votes = (Number(opt.votes) || 0) + 1;
  participant.points += pointsEarned;
  participant.picksCount += 1;

  t.userPicks[pickKey] = {
    userId,
    derbyId,
    pick,
    boosted: Boolean(use2xVideoBoost),
    pointsEarned,
    ts: new Date().toISOString()
  };

  return {
    ok: true,
    derbyId,
    pick,
    boosted: Boolean(use2xVideoBoost),
    pointsEarned,
    gainedPower,
    gainedCh,
    revenueTriggered,
    overview: getTournamentOverview(store, userId).tournament
  };
}

/**
 * Viral Derbi Daveti (Üye Toplama): Referans kaydeder (+80 GP) + +120 TP + 20 CH verir.
 */
export function claimTournamentInviteBoost(store, { userId = 'u_demo', invitedHandle } = {}) {
  const t = ensureTournament(store);
  const referredUserId = invitedHandle
    ? String(invitedHandle).trim().slice(0, 40)
    : `tref_${Date.now()}_${Math.floor(Math.random() * 999)}`;

  const refRes = registerPartnerReferral(store, { partnerId: userId, referredUserId });
  if (!refRes.ok) {
    return { ok: false, reason: refRes.reason };
  }

  const { participant, user } = ensureParticipant(t, store, userId);
  participant.points += 120;
  participant.invitesCount += 1;
  user.chPoints += 20;
  user.lastActiveAt = new Date().toISOString();

  return {
    ok: true,
    pointsEarned: 120,
    gainedPower: 80,
    gainedCh: 20,
    partnerTotalReferrals: refRes.partnerTotalReferrals,
    overview: getTournamentOverview(store, userId).tournament
  };
}

/**
 * Sponsorlu Derbi Sorusu ($0.05 CPVA B2B sponsor geliri -> %55 net kasa kârı).
 */
export function claimSponsoredTournamentBonus(store, { eventId, userId = 'u_demo', answer } = {}) {
  const t = ensureTournament(store);
  const sq = t.sponsorQuestion;
  const cleanAnswer = String(answer || '').trim();
  if (!cleanAnswer || !sq.options.includes(cleanAnswer)) {
    return { ok: false, reason: 'Geçerli bir seçenek seçmelisin.' };
  }
  if (t.sponsorClaims[userId]) {
    return { ok: false, reason: 'Bu haftaki sponsorlu derbi bonusunu zaten aldın.' };
  }

  const revenueTriggered = recordExternalRevenue(store, {
    eventId: eventId || `sq_${userId}_${Date.now()}`,
    channel: 'b2b_sponsor',
    grossUsd: sq.cpvaUsd || 0.05,
    userId,
    note: `sponsored_derby_q:${cleanAnswer}`
  });

  const { participant, user } = ensureParticipant(t, store, userId);
  participant.points += sq.rewardTp || 100;
  user.chPoints += sq.rewardCh || 25;
  user.lastActiveAt = new Date().toISOString();

  addPowerLedger(store, {
    userId,
    delta: 35,
    reason: 'tournament_sponsor_bonus',
    refId: sq.id
  });

  t.sponsorClaims[userId] = {
    answer: cleanAnswer,
    ts: new Date().toISOString()
  };

  return {
    ok: true,
    answer: cleanAnswer,
    pointsEarned: sq.rewardTp || 100,
    gainedCh: sq.rewardCh || 25,
    gainedPower: 35,
    revenueTriggered,
    overview: getTournamentOverview(store, userId).tournament
  };
}
