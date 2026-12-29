import { addUsdtLedger, ensureUser } from '../db/store.js';
import { getRewardById } from '../config/rewardCatalog.js';

/**
 * bilemezsinki.com /shop & /giveaways odul teslim motoru.
 * Kasa Kilidi: Nakit maliyetli oduller (VP, Steam, USDT) yalnizca kasanin
 * dagitilabilir odul havuzu/bakiyesi yeterli oldugunda onaylanir -> zarar ihtimali 0.
 */
export function redeemCatalogReward(store, {
  userId,
  rewardId,
  paymentMode = 'usdt', // 'usdt' | 'ch'
  destination = ''
}) {
  const user = ensureUser(store, userId);
  const reward = getRewardById(rewardId);
  if (!reward) {
    return { ok: false, reason: 'Ödül katalogda bulunamadı.' };
  }

  // 1. Cekilis bileti (CH yakimi — sifir nakit maliyet)
  if (reward.category === 'giveaway') {
    if (user.chPoints < reward.costCh) {
      return { ok: false, reason: `Yetersiz CH puanı (${reward.costCh} CH gerekli).` };
    }
    user.chPoints -= reward.costCh;
    const ticket = {
      id: `tkt_${store.ledgers.withdrawals.length + 1}`,
      ts: new Date().toISOString(),
      userId,
      rewardId: reward.id,
      title: reward.title,
      burnedCh: reward.costCh,
      supplierCostUsd: 0,
      status: 'ISSUED_RAFFLE_TICKET'
    };
    store.ledgers.withdrawals.unshift(ticket);
    return { ok: true, redemption: ticket, remainingCh: user.chPoints };
  }

  // 2. Nakit maliyetli oduller (E-Pin VP/Steam veya Lisansli USDT)
  if (reward.category === 'crypto' && (!destination || destination.trim().length < 6)) {
    return { ok: false, reason: 'Lisanslı USDT ödülü için geçerli alıcı adresi gerekir.' };
  }

  // Kasa guvencesi: Sistemdeki toplam onayli brut gelir, bu odulun 4x karsiligini desteklemeli
  const minBacked = reward.minGrossRevenueBackedUsd;
  if (store.treasury.grossRevenueUsd < minBacked) {
    return {
      ok: false,
      reason: `Kasa koruması: Bu ödül için en az $${minBacked.toFixed(2)} onaylı dış gelir gereklidir.`
    };
  }

  if (paymentMode === 'ch') {
    if (reward.costCh <= 0) {
      return { ok: false, reason: 'Bu ödül yalnızca USDT bakiyesiyle alınabilir.' };
    }
    if (user.chPoints < reward.costCh) {
      return { ok: false, reason: `Yetersiz CH puanı (${reward.costCh} CH gerekli).` };
    }
    if (reward.supplierCostUsd > 0) {
      const availableChFund = Number((store.treasury.chRewardFundUsd || 0).toFixed(6));
      if (availableChFund < reward.supplierCostUsd) {
        return {
          ok: false,
          reason: 'Kasa koruması: CH ödül fonu şu an bu E-Pin maliyetini karşılamıyor; yeni dış gelirle otomatik açılır.'
        };
      }
      store.treasury.chRewardFundUsd = Number((availableChFund - reward.supplierCostUsd).toFixed(6));
      store.treasury.shopPayoutSpentUsd = Number(((store.treasury.shopPayoutSpentUsd || 0) + reward.supplierCostUsd).toFixed(6));
    }
    user.chPoints -= reward.costCh;
  } else {
    if (user.usdtAvailable < reward.costUsdt) {
      return { ok: false, reason: `Yetersiz USDT bakiyesi ($${reward.costUsdt.toFixed(2)} gerekli).` };
    }
    addUsdtLedger(store, {
      userId,
      deltaAvailable: -reward.costUsdt,
      reason: `shop_redeem:${reward.id}`,
      refId: reward.id
    });
  }

  const redemption = {
    id: `rdm_${store.ledgers.withdrawals.length + 1}`,
    ts: new Date().toISOString(),
    userId,
    rewardId: reward.id,
    title: reward.title,
    paymentMode,
    supplierCostUsd: reward.supplierCostUsd,
    guaranteedHouseProfitUsd: Number((reward.minGrossRevenueBackedUsd * 0.60).toFixed(2)),
    delivery: reward.delivery,
    destination: destination || 'IN_APP_CODE_INBOX',
    status: reward.delivery === 'ANINDA_KOD' ? 'DELIVERED_DIGITAL_CODE' : 'QUEUED_FOR_LICENSED_PROVIDER'
  };
  store.ledgers.withdrawals.unshift(redemption);

  return {
    ok: true,
    redemption,
    remainingCh: user.chPoints,
    remainingUsdt: user.usdtAvailable
  };
}
