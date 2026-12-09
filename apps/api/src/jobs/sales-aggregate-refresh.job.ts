/**
 * Replenishment plan B1 (R9) — nightly re-aggregation of the last 35 days of
 * orders into DailySalesAggregate (services/sales-aggregate.service.ts).
 *
 * Why: only Amazon and eBay orders write their sales the moment they arrive.
 * Shopify and Etsy orders, and cancellations, reached the reorder speed only
 * when someone pressed a manual refresh. One nightly pass over all channels
 * fixes that without editing the webhook files (Outbound owns them); the lag
 * is at most one day. Rows from Amazon / eBay / Shopify reports are kept.
 *
 * Schedule: '45 2 * * *' UTC — after sales-report ingest (02:00), before the
 * forecast (03:30) and the replenishment recompute (04:30).
 * Default-on; opt out via NEXUS_ENABLE_SALES_AGGREGATE_REFRESH_CRON=0.
 * Through lib/cron/clustered.ts: once per tick, once per business.
 */

import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { refreshSalesAggregates } from '../services/sales-aggregate.service.js'

export const SALES_AGGREGATE_REFRESH_DAYS = 35

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

export async function runSalesAggregateRefreshOnce(now = new Date()): Promise<void> {
  try {
    await recordCronRun('sales-aggregate-refresh', async () => {
      const from = new Date(now.getTime() - SALES_AGGREGATE_REFRESH_DAYS * 86_400_000)
      const r = await refreshSalesAggregates({ from, to: now })
      return `${r.daysProcessed} day(s): ${r.rowsWritten} row(s) written, ${r.rowsSkipped} removed`
    })
  } catch (err) {
    logger.error('sales-aggregate-refresh cron: failure', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function startSalesAggregateRefreshCron(): void {
  if (scheduledTask) {
    logger.warn('sales-aggregate-refresh cron already started — skipping')
    return
  }
  const schedule = process.env.NEXUS_SALES_AGGREGATE_REFRESH_SCHEDULE ?? '45 2 * * *'
  if (!cron.validate(schedule)) {
    logger.error('sales-aggregate-refresh cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => { await runSalesAggregateRefreshOnce() })
  logger.info('sales-aggregate-refresh cron: scheduled', { schedule })
}

export function stopSalesAggregateRefreshCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}
