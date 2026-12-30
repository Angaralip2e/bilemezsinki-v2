/**
 * bilemezsinki.com /shop ve /giveaways ile birebir uyumlu Odul Katalogu
 * Kural: Her odulun CH/USDT maliyeti, sistemde en az 4x dis gelir uretildikten sonra
 * ve CH odul fonu (7.5%) tedarik maliyetini karsiladiginda acilir (1.250 CH / $1 baz).
 */
export const BILEMEZSINKI_REWARD_CATALOG = [
  {
    id: 'vp_375',
    category: 'epin',
    title: 'Valorant 375 VP (Anında Kod)',
    costCh: 3500,
    costUsdt: 2.80,
    supplierCostUsd: 2.80,
    minGrossRevenueBackedUsd: 11.20, // 4x kasa koruma kuralı
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'steam_5',
    category: 'epin',
    title: 'Steam $5 Cüzdan Kodu',
    costCh: 6250,
    costUsdt: 5.00,
    supplierCostUsd: 5.00,
    minGrossRevenueBackedUsd: 20.00,
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'raffle_ticket',
    category: 'giveaway',
    title: 'Haftalık Büyük Çekiliş Bileti',
    costCh: 50,
    costUsdt: 0,
    supplierCostUsd: 0, // CH puan yakimi -> kasa yuku azalir, sifir nakit maliyet
    minGrossRevenueBackedUsd: 0,
    delivery: 'CEKILIS_BILETI'
  },
  {
    id: 'usdt_l2_1',
    category: 'crypto',
    title: 'Lisanslı L2 $1.00 USDT Ödülü',
    costCh: 0,
    costUsdt: 1.00,
    supplierCostUsd: 1.00,
    minGrossRevenueBackedUsd: 4.00,
    delivery: 'LISANSLI_PAYOUT'
  },
  {
    id: 'usdt_l2_5',
    category: 'crypto',
    title: 'Lisanslı L2 $5.00 USDT Ödülü',
    costCh: 0,
    costUsdt: 5.00,
    supplierCostUsd: 5.00,
    minGrossRevenueBackedUsd: 20.00,
    delivery: 'LISANSLI_PAYOUT'
  },
  {
    id: 'uc_60',
    category: 'epin',
    title: 'PUBG Mobile 60 UC (Anında Kod)',
    costCh: 1250,
    costUsdt: 1.00,
    supplierCostUsd: 0.99,
    minGrossRevenueBackedUsd: 4.00,
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'gift_media_1m',
    category: 'epin',
    title: 'Dijital Yayın & Müzik 1 Ay Kodu',
    costCh: 4400,
    costUsdt: 3.50,
    supplierCostUsd: 3.50,
    minGrossRevenueBackedUsd: 14.00,
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'daily_mini_raffle',
    category: 'giveaway',
    title: 'Günlük Mini E-Pin Çekilişi Bileti',
    costCh: 25,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'CEKILIS_BILETI'
  },
  {
    id: 'cos_frame_teal',
    category: 'cosmetic',
    cosmeticSlot: 'frame',
    cosmeticValue: 'teal',
    title: 'Zümrüt Neon Profil Çerçevesi',
    costCh: 250,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'ANINDA_KOZMETIK'
  },
  {
    id: 'cos_frame_gold',
    category: 'cosmetic',
    cosmeticSlot: 'frame',
    cosmeticValue: 'gold',
    title: 'Altın Arena Profil Çerçevesi',
    costCh: 350,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'ANINDA_KOZMETIK'
  },
  {
    id: 'cos_name_gold',
    category: 'cosmetic',
    cosmeticSlot: 'nameColor',
    cosmeticValue: 'gold',
    title: 'Altın Oyuncu İsmi Rengi',
    costCh: 300,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'ANINDA_KOZMETIK'
  },
  {
    id: 'cos_title_kahin',
    category: 'cosmetic',
    cosmeticSlot: 'title',
    cosmeticValue: 'Derbi Kahini',
    title: 'Özel Unvan: Derbi Kahini',
    costCh: 450,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'ANINDA_KOZMETIK'
  },
  {
    id: 'cos_title_cirak',
    category: 'cosmetic',
    cosmeticSlot: 'title',
    cosmeticValue: 'Çaylak Kâhin',
    title: 'Başlangıç Unvanı: Çaylak Kâhin',
    costCh: 100,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'ANINDA_KOZMETIK'
  },
  {
    id: 'cos_title_btc',
    category: 'cosmetic',
    cosmeticSlot: 'title',
    cosmeticValue: 'BTC Avcısı',
    title: 'Özel Unvan: BTC Avcısı',
    costCh: 150,
    costUsdt: 0,
    supplierCostUsd: 0,
    minGrossRevenueBackedUsd: 0,
    delivery: 'ANINDA_KOZMETIK'
  }
];

export function getRewardById(rewardId) {
  return BILEMEZSINKI_REWARD_CATALOG.find(r => r.id === rewardId) || null;
}
