import { BULLETIN_EVENTS } from './bulletinService.js';

let cachedFeed = null;
let cachedAtMs = 0;

const BLOCKED_MEDIA_KEYS = new Set([
  'logo', 'logos', 'crest', 'crests', 'flag', 'flags', 'badge', 'badges',
  'image', 'images', 'icon', 'iconurl', 'avatar', 'photo', 'thumbnail', 'media'
]);

export function clearSportsFeedCache() {
  cachedFeed = null;
  cachedAtMs = 0;
}

function stripForbiddenKeys(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(stripForbiddenKeys);
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (BLOCKED_MEDIA_KEYS.has(k.toLowerCase())) continue;
    clean[k] = typeof v === 'object' ? stripForbiddenKeys(v) : v;
  }
  return clean;
}

function formatCloseLabel(closesInMin) {
  if (closesInMin < 60) return `${Math.max(1, Math.round(closesInMin))} dk kaldı`;
  const h = Math.floor(closesInMin / 60);
  const m = Math.round(closesInMin % 60);
  return m > 0 ? `${h} sa ${m} dk` : `${h} sa kaldı`;
}

/**
 * Herhangi bir ham fikstur nesnesini ZERO_THIRD_PARTY_LOGOS kuralina gore
 * yalnizca metin bazli BULLETIN_EVENTS formatina donusturur.
 */
export function sanitizeFixtureEvent(raw, idx = 0, nowMs = Date.now()) {
  const src = stripForbiddenKeys(raw || {});

  // API-Football response elemani kontrolu
  if (src.fixture && src.teams && src.teams.home && src.teams.away) {
    const fid = String(src.fixture.id || idx + 1).replace(/[^a-zA-Z0-9_-]/g, '');
    const kickoffMs = src.fixture.date ? new Date(src.fixture.date).getTime() : (nowMs + (idx + 1) * 3600000);
    const closesInMin = Math.max(5, Math.round((kickoffMs - nowMs) / 60000));
    const leagueName = String(src.league?.name || 'Uluslararası Lig').trim().slice(0, 48);
    const home = String(src.teams.home.name || 'Ev Sahibi').trim().slice(0, 32);
    const away = String(src.teams.away.name || 'Deplasman').trim().slice(0, 32);
    return {
      id: `live_${fid}`,
      cat: 'Futbol',
      closingSoon: closesInMin <= 60,
      closesInMin,
      participants: 600 + ((idx * 173) % 1400),
      league: `${leagueName} · ${formatCloseLabel(closesInMin)}`,
      title: `${home} — ${away}`,
      homeForm: ['G', 'B', 'G', 'G', 'M'],
      awayForm: ['G', 'M', 'G', 'B', 'G'],
      sentLeft: 52,
      sentLeftLabel: 'Ev Sahibi',
      sentRightLabel: 'Diğer',
      statLine: 'Telifsiz canlı fikstür verisi (metin modu)',
      options: [
        { k: 'MS 1', o: 2.05 },
        { k: 'X', o: 3.35 },
        { k: 'MS 2', o: 3.10 },
        { k: '2.5 Üst', o: 1.72 }
      ]
    };
  }

  const rawId = String(src.id || `live_${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = rawId.startsWith('live_') || BULLETIN_EVENTS.some(b => b.id === rawId) ? rawId : `live_${rawId}`;
  const closesInMin = Math.max(5, Math.round(Number(src.closesInMin) || 90));
  const title = String(src.title || '').trim().slice(0, 80);
  if (!title) return null;

  const opts = Array.isArray(src.options) && src.options.length >= 2
    ? src.options.slice(0, 6).map(o => ({
      k: String(o.k || o.label || 'Seçim').trim().slice(0, 20),
      o: Number(Math.min(50, Math.max(1.05, Number(o.o || o.odds || 2.0))).toFixed(2))
    }))
    : [
      { k: 'MS 1', o: 2.0 },
      { k: 'X', o: 3.3 },
      { k: 'MS 2', o: 3.1 }
    ];

  return {
    id,
    cat: String(src.cat || 'Futbol').trim().slice(0, 24),
    closingSoon: Boolean(src.closingSoon ?? closesInMin <= 60),
    closesInMin,
    participants: Math.max(0, Math.round(Number(src.participants) || 500)),
    league: String(src.league || `Canlı Bülten · ${formatCloseLabel(closesInMin)}`).trim().slice(0, 60),
    title,
    homeForm: Array.isArray(src.homeForm) ? src.homeForm.slice(0, 5) : ['G', 'B', 'G', 'M', 'G'],
    awayForm: Array.isArray(src.awayForm) ? src.awayForm.slice(0, 5) : ['G', 'G', 'B', 'M', 'G'],
    sentLeft: Math.min(95, Math.max(5, Math.round(Number(src.sentLeft) || 50))),
    sentLeftLabel: String(src.sentLeftLabel || 'Ev Sahibi').trim().slice(0, 20),
    sentRightLabel: String(src.sentRightLabel || 'Diğer').trim().slice(0, 20),
    statLine: String(src.statLine || 'Canlı metin tabanlı maç verisi').trim().slice(0, 90),
    options: opts
  };
}

/**
 * Canli telifsiz spor fikstur akisi.
 * Anahtar/URL yoksa veya ag hatasi olursa cokmeden seed BULLETIN_EVENTS dondurur.
 */
export async function fetchLiveSportsBulletin({
  apiKey = '',
  feedUrl = '',
  fetchImpl = globalThis.fetch,
  ttlMs = 300000,
  nowMs = Date.now(),
  forceRefresh = false
} = {}) {
  const key = String(apiKey || '').trim();
  const url = String(feedUrl || '').trim();
  if (!key && !url) {
    return {
      ok: true,
      source: 'seed_fallback',
      zeroThirdPartyLogos: true,
      events: BULLETIN_EVENTS
    };
  }

  if (!forceRefresh && cachedFeed && (nowMs - cachedAtMs) < ttlMs) {
    return cachedFeed;
  }

  try {
    const targetUrl = url || 'https://v3.football.api-sports.io/fixtures?next=12';
    const headers = { Accept: 'application/json' };
    if (!url && key) headers['x-apisports-key'] = key;
    else if (url && key) headers['Authorization'] = `Bearer ${key}`;

    const resp = await fetchImpl(targetUrl, { method: 'GET', headers });
    if (!resp || !resp.ok) {
      throw new Error(`HTTP ${resp ? resp.status : 'NO_RESPONSE'}`);
    }
    const data = await resp.json();
    const rawList = Array.isArray(data)
      ? data
      : (Array.isArray(data?.events)
        ? data.events
        : (Array.isArray(data?.matches)
          ? data.matches
          : (Array.isArray(data?.response) ? data.response : [])));

    const liveEvents = rawList
      .map((item, idx) => sanitizeFixtureEvent(item, idx, nowMs))
      .filter(Boolean);

    if (!liveEvents.length) {
      throw new Error('Canlı fikstür yanıtı boş döndü.');
    }

    const liveCats = new Set(liveEvents.map(e => e.cat));
    const supplement = BULLETIN_EVENTS.filter(e => !liveCats.has(e.cat));
    const merged = [...liveEvents, ...supplement];

    cachedFeed = {
      ok: true,
      source: 'live_api',
      zeroThirdPartyLogos: true,
      liveCount: liveEvents.length,
      events: merged
    };
    cachedAtMs = nowMs;
    return cachedFeed;
  } catch (err) {
    return {
      ok: true,
      source: 'seed_fallback',
      zeroThirdPartyLogos: true,
      fallbackReason: err.message || String(err),
      events: BULLETIN_EVENTS
    };
  }
}
