import { distributeGlobalBlock } from './revenueAndBlockService.js';
import { appendAuditLog } from './auditAndComplianceService.js';
import { releaseMaturedHolds } from './escrowHoldService.js';

/**
 * 10 Dakikalik Otomatik Tek Kuresel Blok Dagitim & Hold Cozme Zamanlayicisi (Gunde 144 Blok)
 */
export function createBlockScheduler(store, { intervalMs = 10 * 60 * 1000, maxRatioOfPending = 1 / 144, onDistributed = null } = {}) {
  let timer = null;

  function runOnce() {
    const released = releaseMaturedHolds(store);
    if (released.releasedCount > 0 && typeof onDistributed === 'function') {
      onDistributed({ holdsReleased: released });
    }
    if (store.treasury.pendingPoolUsd <= 0.0001) {
      return { skipped: true, reason: 'EMPTY_POOL', holdsReleased: released };
    }
    const result = distributeGlobalBlock(store, { maxRatioOfPending });
    if (result.ok) {
      appendAuditLog(store, {
        eventType: 'GLOBAL_BLOCK_DISTRIBUTED',
        actorId: 'scheduler',
        payload: {
          blockNumber: result.block.blockNumber,
          distributedUsd: result.block.distributedUsd,
          recipientCount: result.block.recipientCount
        }
      });
      if (typeof onDistributed === 'function') onDistributed(result);
    }
    return { ...result, holdsReleased: released };
  }

  return {
    runOnce,
    start() {
      if (timer) return;
      timer = setInterval(runOnce, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  };
}
