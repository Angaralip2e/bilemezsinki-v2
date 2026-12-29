import { addUsdtLedger, ensureUser } from '../db/store.js';
import { getRewardById } from '../config/rewardCatalog.js';
import { assignNextEpinCode, getAvailableEpinCount } from './epinVaultService.js';

/**
 * bilemezsinki.com /shop & /giveaways odul teslim motoru.
 * Kasa Kilidi: Nakit maliyetli oduller (VP, Steam, UC, USDT) yalnizca kasanin
 * dagitilabilir odul havuzu/bakiyesi yeterli ve (anlik E-Pin icin) kod stogu varken onaylanir -> zarar ihtimali 0.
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

  // 1B. Sifir maliyetli kozmetik & statu urunleri (CH yakimi — $0 kasa maliyeti)
  if (reward.category === 'cosmetic') {
    if (!Array.isArray(user.ownedCosmetics)) user.ownedCosmetics = [];
    if (!user.equippedCosmetics || typeof user.equippedCosmetics !== 'object') {
      user.equippedCosmetics = { frame: null, nameColor: null, title: null };
    }
    if (user.ownedCosmetics.includes(reward.id)) {
      return { ok: false, reason: 'Bu kozmetik ürüne zaten sahipsin.' };
    }
    if (user.chPoints < reward.costCh) {
      return { ok: false, reason: `Yetersiz CH puanı (${reward.costCh} CH gerekli).` };
    }
    user.chPoints -= reward.costCh;
    user.ownedCosmetics.push(reward.id);
    if (reward.cosmeticSlot) {
      user.equippedCosmetics[reward.cosmeticSlot] = reward.cosmeticValue;
    }
    const item = {
      id: `cos_${store.ledgers.withdrawals.length + 1}`,
      ts: new Date().toISOString(),
      userId,
      rewardId: reward.id,
      title: reward.title,
      burnedCh: reward.costCh,
      supplierCostUsd: 0,
      cosmeticSlot: reward.cosmeticSlot,
      cosmeticValue: reward.cosmeticValue,
      status: 'ISSUED_COSMETIC'
    };
    store.ledgers.withdrawals.unshift(item);
    return {
      ok: true,
      redemption: item,
      remainingCh: user.chPoints,
      ownedCosmetics: [...user.ownedCosmetics],
      equippedCosmetics: { ...user.equippedCosmetics }
    };
  }

  // 2. Nakit maliyetli oduller (E-Pin VP/Steam/UC veya Lisansli USDT)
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

  // Once tum bakiye, fon ve stok kontrolleri yapilir (stok yoksa SIFIR kesinti)
  let availableChFund = 0;
  if (paymentMode === 'ch') {
    if (reward.costCh <= 0) {
      return { ok: false, reason: 'Bu ödül yalnızca USDT bakiyesiyle alınabilir.' };
    }
    if (user.chPoints < reward.costCh) {
      return { ok: false, reason: `Yetersiz CH puanı (${reward.costCh} CH gerekli).` };
    }
    if (reward.supplierCostUsd > 0) {
      availableChFund = Number((store.treasury.chRewardFundUsd || 0).toFixed(6));
      if (availableChFund < reward.supplierCostUsd) {
        return {
          ok: false,
          reason: 'Kasa koruması: CH ödül fonu şu an bu E-Pin maliyetini karşılamıyor; yeni dış gelirle otomatik açılır.'
        };
      }
    }
  } else {
    if (user.usdtAvailable < reward.costUsdt) {
      return { ok: false, reason: `Yetersiz USDT bakiyesi ($${reward.costUsdt.toFixed(2)} gerekli).` };
    }
  }

  if (reward.delivery === 'ANINDA_KOD' && getAvailableEpinCount(store, reward.id) < 1) {
    return {
      ok: false,
      outOfStock: true,
      reason: 'Bu E-Pin ürününün anlık kod stoğu tükendi; yeni stok eklendiğinde otomatik açılır.'
    };
  }

  // Kontroller gecti -> kesinti + atomik kod atamasi
  if (paymentMode === 'ch') {
    if (reward.supplierCostUsd > 0) {
      store.treasury.chRewardFundUsd = Number((availableChFund - reward.supplierCostUsd).toFixed(6));
      store.treasury.shopPayoutSpentUsd = Number(((store.treasury.shopPayoutSpentUsd || 0) + reward.supplierCostUsd).toFixed(6));
    }
    user.chPoints -= reward.costCh;
  } else {
    addUsdtLedger(store, {
      userId,
      deltaAvailable: -reward.costUsdt,
      reason: `shop_redeem:${reward.id}`,
      refId: reward.id
    });
  }

  const redemptionId = `rdm_${store.ledgers.withdrawals.length + 1}`;
  let assigned = null;
  if (reward.delivery === 'ANINDA_KOD') {
    assigned = assignNextEpinCode(store, { rewardId: reward.id, userId, redemptionId });
  }

  const redemption = {
    id: redemptionId,
    ts: new Date().toISOString(),
    userId,
    rewardId: reward.id,
    title: reward.title,
    paymentMode,
    supplierCostUsd: reward.supplierCostUsd,
    guaranteedHouseProfitUsd: Number((reward.minGrossRevenueBackedUsd * 0.60).toFixed(2)),
    delivery: reward.delivery,
    destination: destination || 'IN_APP_CODE_INBOX',
    deliveredCode: assigned && assigned.ok ? assigned.code : null,
    maskedCode: assigned && assigned.ok ? assigned.maskedCode : null,
    status: reward.delivery === 'ANINDA_KOD' ? 'DELIVERED_DIGITAL_CODE' : 'QUEUED_FOR_LICENSED_PROVIDER'
  };
  store.ledgers.withdrawals.unshift(redemption);

  return {
    ok: true,
    redemption,
    remainingCh: user.chPoints,
    remainingUsdt: user.usdtAvailable,
    stockRemaining: reward.delivery === 'ANINDA_KOD' ? getAvailableEpinCount(store, reward.id) : null
  };
}

export function equipUserCosmetic(store, { userId, rewardId }) {
  const user = ensureUser(store, userId);
  const reward = getRewardById(rewardId);
  if (!reward || reward.category !== 'cosmetic') {
    return { ok: false, reason: 'Geçersiz kozmetik ürün.' };
  }
  if (!Array.isArray(user.ownedCosmetics) || !user.ownedCosmetics.includes(rewardId)) {
    return { ok: false, reason: 'Bu kozmetik ürün henüz satın alınmamış.' };
  }
  if (!user.equippedCosmetics || typeof user.equippedCosmetics !== 'object') {
    user.equippedCosmetics = { frame: null, nameColor: null, title: null };
  }
  const slot = reward.cosmeticSlot;
  const currentlyEquipped = user.equippedCosmetics[slot] === reward.cosmeticValue;
  user.equippedCosmetics[slot] = currentlyEquipped ? null : reward.cosmeticValue;
  return {
    ok: true,
    equipped: !currentlyEquipped,
    ownedCosmetics: [...user.ownedCosmetics],
    equippedCosmetics: { ...user.equippedCosmetics }
  };
}
