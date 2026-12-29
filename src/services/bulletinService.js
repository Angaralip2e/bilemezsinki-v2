export const BULLETIN_EVENTS = [
  {
    id: 'm1',
    cat: 'Futbol',
    closingSoon: true,
    closesInMin: 42,
    participants: 2480,
    league: 'Trendyol Süper Lig · 42 dk kaldı',
    title: 'Galatasaray — Fenerbahçe',
    homeForm: ['G', 'G', 'B', 'G', 'G'],
    awayForm: ['G', 'G', 'G', 'M', 'G'],
    sentLeft: 56,
    sentLeftLabel: 'Ev Sahibi',
    sentRightLabel: 'Diğer',
    statLine: 'Son 5 derbide ort. 2.8 gol · KG Var %72',
    options: [
      { k: 'MS 1', o: 2.05 },
      { k: 'X', o: 3.60 },
      { k: 'MS 2', o: 3.10 },
      { k: 'KG Var', o: 1.55 }
    ]
  },
  {
    id: 'm2',
    cat: 'Futbol',
    closingSoon: false,
    closesInMin: 185,
    participants: 1940,
    league: 'UEFA Şampiyonlar Ligi · 22:00',
    title: 'Real Madrid — Bayern Münih',
    homeForm: ['G', 'G', 'G', 'B', 'G'],
    awayForm: ['G', 'M', 'G', 'G', 'G'],
    sentLeft: 61,
    sentLeftLabel: 'Ev Sahibi',
    sentRightLabel: 'Diğer',
    statLine: 'Son 6 karşılaşmada %83 2.5 Üst',
    options: [
      { k: 'MS 1', o: 2.10 },
      { k: 'X', o: 3.40 },
      { k: 'MS 2', o: 2.95 },
      { k: '2.5 Üst', o: 1.68 }
    ]
  },
  {
    id: 'm7',
    cat: 'Futbol',
    closingSoon: false,
    closesInMin: 130,
    participants: 1320,
    league: 'Trendyol Süper Lig · 20:00',
    title: 'Beşiktaş — Trabzonspor',
    homeForm: ['G', 'B', 'G', 'M', 'G'],
    awayForm: ['B', 'G', 'G', 'B', 'M'],
    sentLeft: 53,
    sentLeftLabel: 'Ev Sahibi',
    sentRightLabel: 'Diğer',
    statLine: 'İç sahada son 4 maçta 2.2 gol ort.',
    options: [
      { k: 'MS 1', o: 1.92 },
      { k: 'X', o: 3.45 },
      { k: 'MS 2', o: 3.55 },
      { k: 'KG Var', o: 1.62 }
    ]
  },
  {
    id: 'm3',
    cat: 'Basketbol',
    closingSoon: true,
    closesInMin: 28,
    participants: 1180,
    league: 'EuroLeague · 28 dk kaldı',
    title: 'Fenerbahçe Beko — Real Madrid',
    homeForm: ['G', 'G', 'G', 'M', 'G'],
    awayForm: ['G', 'M', 'G', 'G', 'G'],
    sentLeft: 58,
    sentLeftLabel: 'Ev Sahibi',
    sentRightLabel: 'Deplasman',
    statLine: 'Ev sahibi maç başı 84.6 sayı ort.',
    options: [
      { k: 'MS 1', o: 1.85 },
      { k: 'MS 2', o: 1.95 },
      { k: '162.5 Üst', o: 1.78 }
    ]
  },
  {
    id: 'm8',
    cat: 'Basketbol',
    closingSoon: false,
    closesInMin: 165,
    participants: 940,
    league: 'EuroLeague · 21:30',
    title: 'Anadolu Efes — Panathinaikos',
    homeForm: ['G', 'M', 'G', 'G', 'G'],
    awayForm: ['G', 'G', 'M', 'G', 'G'],
    sentLeft: 49,
    sentLeftLabel: 'Ev Sahibi',
    sentRightLabel: 'Deplasman',
    statLine: 'Son 4 randevuda ortalama 166 sayı',
    options: [
      { k: 'MS 1', o: 2.02 },
      { k: 'MS 2', o: 1.82 },
      { k: '165.5 Üst', o: 1.84 }
    ]
  },
  {
    id: 'm4',
    cat: 'Voleybol',
    closingSoon: false,
    closesInMin: 110,
    participants: 890,
    league: 'Sultanlar Ligi · 19:00',
    title: 'VakıfBank — Eczacıbaşı',
    homeForm: ['G', 'G', 'G', 'G', 'M'],
    awayForm: ['G', 'G', 'M', 'G', 'G'],
    sentLeft: 63,
    sentLeftLabel: 'Ev Sahibi',
    sentRightLabel: 'Deplasman',
    statLine: 'Son 5 derbinin 4’ü 4+ sette bitti',
    options: [
      { k: 'MS 1', o: 1.72 },
      { k: 'MS 2', o: 2.10 },
      { k: '3.5 Set Üst', o: 1.65 }
    ]
  },
  {
    id: 'm5',
    cat: 'E-Spor',
    closingSoon: true,
    closesInMin: 19,
    participants: 1410,
    league: 'VCT Valorant · 19 dk kaldı',
    title: 'FUT Esports — Fnatic',
    homeForm: ['G', 'G', 'M', 'G', 'G'],
    awayForm: ['G', 'M', 'G', 'G', 'G'],
    sentLeft: 44,
    sentLeftLabel: 'FUT',
    sentRightLabel: 'Fnatic',
    statLine: 'Ascent haritasında FUT %70 galibiyet',
    options: [
      { k: 'MS 1', o: 2.25 },
      { k: 'MS 2', o: 1.62 },
      { k: '2.5 Harita Üst', o: 1.88 }
    ]
  },
  {
    id: 'm9',
    cat: 'E-Spor',
    closingSoon: false,
    closesInMin: 145,
    participants: 1270,
    league: 'CS2 Major · 21:00',
    title: 'Natus Vincere — Team Vitality',
    homeForm: ['G', 'G', 'G', 'M', 'G'],
    awayForm: ['G', 'G', 'M', 'G', 'G'],
    sentLeft: 51,
    sentLeftLabel: 'NAVI',
    sentRightLabel: 'Vitality',
    statLine: 'Son 3 BO3 serisi karar haritasına gitti',
    options: [
      { k: 'MS 1', o: 1.98 },
      { k: 'MS 2', o: 1.84 },
      { k: '2.5 Harita Üst', o: 1.90 }
    ]
  },
  {
    id: 'm6',
    cat: 'Döviz',
    closingSoon: false,
    closesInMin: 240,
    participants: 1650,
    league: 'Hızlı Finans · Gün Sonu',
    title: 'Euro 56 TRY Üstünde Kapanır mı?',
    homeForm: ['▲', '▲', '▼', '▲', '▲'],
    awayForm: [],
    sentLeft: 42,
    sentLeftLabel: 'EVET',
    sentRightLabel: 'HAYIR',
    statLine: 'Hedef aşım kuralı: yalnızca > 56.00 geçerli',
    options: [
      { k: 'EVET', o: 2.30 },
      { k: 'HAYIR', o: 1.65 }
    ]
  },
  {
    id: 'm10',
    cat: 'Döviz',
    closingSoon: true,
    closesInMin: 48,
    participants: 1820,
    league: 'Altın & Emtia · 48 dk kaldı',
    title: 'Ons Altın $2.750 Üstünü Görür mü?',
    homeForm: ['▲', '▲', '▲', '▼', '▲'],
    awayForm: [],
    sentLeft: 67,
    sentLeftLabel: 'EVET',
    sentRightLabel: 'HAYIR',
    statLine: 'Haftalık trend: +%1.9 · Yüksek talep',
    options: [
      { k: 'EVET', o: 1.74 },
      { k: 'HAYIR', o: 2.08 }
    ]
  }
];

function ensureUserList(mapObj, userId) {
  if (!Array.isArray(mapObj[userId])) mapObj[userId] = [];
  return mapObj[userId];
}

function getUserSets(store, userId) {
  if (!store.userFavorites || typeof store.userFavorites !== 'object') store.userFavorites = { u_demo: ['m1'] };
  if (!store.userAlarms || typeof store.userAlarms !== 'object') store.userAlarms = { u_demo: ['m1'] };
  return {
    favs: ensureUserList(store.userFavorites, userId),
    alarms: ensureUserList(store.userAlarms, userId)
  };
}

function getMaxOdds(event) {
  return (event.options || []).reduce((max, o) => Math.max(max, Number(o.o) || 0), 0);
}

/**
 * Zengin Spor & Finans bülteni: kategori sayacı, Türkçe arama, sıralama, favori & alarm bilgisi.
 */
export function getBulletinFeed(store, {
  userId = 'u_demo',
  category = 'Tümü',
  q = '',
  sort = 'popular',
  eventsOverride = null,
  feedSource = 'seed_fallback'
} = {}) {
  const sourceEvents = Array.isArray(eventsOverride) && eventsOverride.length > 0 ? eventsOverride : BULLETIN_EVENTS;
  const { favs, alarms } = getUserSets(store, userId);
  const favSet = new Set(favs);
  const alarmSet = new Set(alarms);

  const categoryCounts = {
    'Tümü': sourceEvents.length,
    'Son1Saat': sourceEvents.filter(m => m.closingSoon).length,
    'Radarim': sourceEvents.filter(m => favSet.has(m.id)).length,
    'Futbol': sourceEvents.filter(m => m.cat === 'Futbol').length,
    'Basketbol': sourceEvents.filter(m => m.cat === 'Basketbol').length,
    'Voleybol': sourceEvents.filter(m => m.cat === 'Voleybol').length,
    'E-Spor': sourceEvents.filter(m => m.cat === 'E-Spor').length,
    'Döviz': sourceEvents.filter(m => m.cat === 'Döviz').length
  };

  let list = sourceEvents.map(m => ({
    ...m,
    isFavorite: favSet.has(m.id),
    hasAlarm: alarmSet.has(m.id),
    maxOdds: Number(getMaxOdds(m).toFixed(2))
  }));

  if (category === 'Son1Saat') {
    list = list.filter(m => m.closingSoon);
  } else if (category === 'Radarim') {
    list = list.filter(m => favSet.has(m.id));
  } else if (category && category !== 'Tümü' && category !== 'Kripto') {
    list = list.filter(m => m.cat === category);
  }

  const query = String(q || '').trim().toLocaleLowerCase('tr-TR');
  if (query) {
    list = list.filter(m => {
      const hay = `${m.title} ${m.league} ${m.cat} ${m.statLine}`.toLocaleLowerCase('tr-TR');
      return hay.includes(query);
    });
  }

  if (sort === 'closing') {
    list.sort((a, b) => a.closesInMin - b.closesInMin);
  } else if (sort === 'odds') {
    list.sort((a, b) => b.maxOdds - a.maxOdds);
  } else {
    list.sort((a, b) => b.participants - a.participants);
  }

  return {
    ok: true,
    feedSource,
    zeroThirdPartyLogos: true,
    totalCount: sourceEvents.length,
    filteredCount: list.length,
    categoryCounts,
    favoriteIds: [...favs],
    alarmIds: [...alarms],
    matches: list
  };
}

export function toggleMatchFavorite(store, { userId = 'u_demo', matchId } = {}) {
  const exists = BULLETIN_EVENTS.some(m => m.id === matchId) || String(matchId || '').startsWith('live_');
  if (!exists) {
    return { ok: false, reason: 'Geçersiz etkinlik.' };
  }
  const { favs, alarms } = getUserSets(store, userId);
  const idx = favs.indexOf(matchId);
  let isFavorite = false;
  if (idx >= 0) {
    favs.splice(idx, 1);
  } else {
    favs.push(matchId);
    isFavorite = true;
  }
  return {
    ok: true,
    matchId,
    isFavorite,
    favoriteIds: [...favs],
    alarmIds: [...alarms]
  };
}

export function toggleMatchAlarm(store, { userId = 'u_demo', matchId } = {}) {
  const exists = BULLETIN_EVENTS.some(m => m.id === matchId) || String(matchId || '').startsWith('live_');
  if (!exists) {
    return { ok: false, reason: 'Geçersiz etkinlik.' };
  }
  const { favs, alarms } = getUserSets(store, userId);
  const idx = alarms.indexOf(matchId);
  let hasAlarm = false;
  if (idx >= 0) {
    alarms.splice(idx, 1);
  } else {
    alarms.push(matchId);
    hasAlarm = true;
    if (!favs.includes(matchId)) {
      favs.push(matchId);
    }
  }
  return {
    ok: true,
    matchId,
    hasAlarm,
    isFavorite: favs.includes(matchId),
    alarmIds: [...alarms],
    favoriteIds: [...favs]
  };
}
