/**
 * eBay Financial Events daily sync cron.
 * Pulls the eBay Sell Finances transactions of the last three days, matches to orders,
 * writes FinancialTransaction rows. Runs at 03:30 UTC daily.
 * Gated behind NEXUS_ENABLE_EBAY_FINANCIAL_CRON=1.
 */

import cron from '../lib/cron/clustered.js'
import { syncLastDaysEbayFinancials } from '../services/ebay-financial-events.service.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

async function runEbayFinancialSync(): Promise<void> {
  try {
    await recordCronRun('ebay-financial-sync', async () => {
      const s = await syncLastDaysEbayFinancials()
      return `fetched=${s.txFetched} created=${s.txCreated} skipped=${s.txSkipped} matched=${s.ordersMatched} accounts=${s.accounts} lists_failed=${s.failedLists} from=${s.windowStart.slice(0, 10)} ms=${s.durationMs}`
    })
  } catch (err) {
    logger.error('ebay-financial-sync cron: failure', {
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

export function startEbayFinancialSyncCron(): void {
  if (scheduledTask) return
  const schedule = process.env.NEXUS_EBAY_FINANCIAL_CRON_SCHEDULE ?? '30 3 * * *'
  if (!cron.validate(schedule)) { logger.error('ebay-financial-sync: invalid schedule', { schedule }); return }
  scheduledTask = cron.schedule(schedule, async () => { await runEbayFinancialSync() })
  logger.info('ebay-financial-sync cron: scheduled', { schedule })
}

export function stopEbayFinancialSyncCron(): void {
  if (scheduledTask) { scheduledTask.stop(); scheduledTask = null }
}

export { runEbayFinancialSync }
