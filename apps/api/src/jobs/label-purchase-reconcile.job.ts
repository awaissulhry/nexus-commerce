/**
 * Outbound T11 (G12) — label purchase reconcile.
 *
 * Every 10 minutes: shipments whose label claim (`labelAttemptId`) is older than 15 minutes and that have no label are
 * a purchase whose answer was lost (a timeout). Each is asked about at its carrier by the attempt id
 * (services/fulfillment/label-attempt.ts `reconcileLabelAttempt`):
 *   - Sendcloud: `GET /parcels?external_reference=<attemptId>` → a standing parcel is recorded as the label (never
 *     bought again); none → the claim is cleared and print-label works again.
 *   - Amazon Buy Shipping cannot be searched (Merchant Fulfillment v0 has no list call and no client reference) → the
 *     claim is cleared and the business gets a "check Seller Central" notice in the bell.
 *
 * Cluster-safe through lib/cron/clustered.ts (hard rule 7); with business profiles on it runs once per business.
 * Default ON; NEXUS_ENABLE_LABEL_RECONCILE_CRON=0 opts out.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { runLabelPurchaseReconcile } from '../services/fulfillment/label-attempt.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

export { runLabelPurchaseReconcile }

export function startLabelPurchaseReconcileCron(): void {
  if (scheduledTask) {
    logger.warn('label-purchase-reconcile cron already started — skipping')
    return
  }
  if (process.env.NEXUS_ENABLE_LABEL_RECONCILE_CRON === '0') {
    logger.info('label-purchase-reconcile cron disabled via env')
    return
  }
  const schedule = process.env.NEXUS_LABEL_RECONCILE_SCHEDULE ?? '*/10 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('label-purchase-reconcile cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await recordCronRun('label-purchase-reconcile', async () => {
      const r = await runLabelPurchaseReconcile()
      return `scanned=${r.scanned} recorded=${r.recorded} cleared=${r.cleared} unverified=${r.unverified} kept=${r.kept}`
    }).catch((err) => {
      logger.error('label-purchase-reconcile cron: failure', { error: err instanceof Error ? err.message : String(err) })
    })
  })
  logger.info('label-purchase-reconcile cron: scheduled', { schedule })
}

export function stopLabelPurchaseReconcileCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}
