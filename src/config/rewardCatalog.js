/**
 * bilemezsinki.com /shop ve /giveaways ile birebir uyumlu Odul Katalogu
 * Kural: Her odulun CH/USDT maliyeti, sistemde en az 2x dis gelir uretildikten sonra acilir.
 */
export const BILEMEZSINKI_REWARD_CATALOG = [
  {
    id: 'vp_375',
    category: 'epin',
    title: 'Valorant 375 VP (Anında Kod)',
    costCh: 100,
    costUsdt: 2.80,
    supplierCostUsd: 2.80,
    minGrossRevenueBackedUsd: 5.60, // Kasa en az $2.80 net kar (2x kuralı)
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'steam_5',
    category: 'epin',
    title: 'Steam $5 Cüzdan Kodu',
    costCh: 180,
    costUsdt: 5.00,
    supplierCostUsd: 5.00,
    minGrossRevenueBackedUsd: 10.00,
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'raffle_ticket',
    category: 'giveaway',
    title: 'Haftalık Büyük Çekiliş Bileti',
    costCh: 25,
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
    minGrossRevenueBackedUsd: 2.00,
    delivery: 'LISANSLI_PAYOUT'
  },
  {
    id: 'usdt_l2_5',
    category: 'crypto',
    title: 'Lisanslı L2 $5.00 USDT Ödülü',
    costCh: 0,
    costUsdt: 5.00,
    supplierCostUsd: 5.00,
    minGrossRevenueBackedUsd: 10.00,
    delivery: 'LISANSLI_PAYOUT'
  },
  {
    id: 'uc_60',
    category: 'epin',
    title: 'PUBG Mobile 60 UC (Anında Kod)',
    costCh: 90,
    costUsdt: 0.99,
    supplierCostUsd: 0.99,
    minGrossRevenueBackedUsd: 2.00,
    delivery: 'ANINDA_KOD'
  },
  {
    id: 'gift_media_1m',
    category: 'epin',
    title: 'Dijital Yayın & Müzik 1 Ay Kodu',
    costCh: 150,
    costUsdt: 3.50,
    supplierCostUsd: 3.50,
    minGrossRevenueBackedUsd: 7.00,
    delivery: 'ANINDA_KOD'
  }
];

export function getRewardById(rewardId) {
  return BILEMEZSINKI_REWARD_CATALOG.find(r => r.id === rewardId) || null;
}
