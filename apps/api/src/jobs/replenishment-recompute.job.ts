/**
 * Replenishment plan A6 (R5) — nightly recompute of the stored replenishment
 * suggestions with the canonical inputs (services/replenishment/suggestions.service.ts).
 *
 * Schedule: '30 4 * * *' UTC — after the forecast (03:30) and before auto-PO
 * (05:00), so the rows ads stock risk, the automation rules and Claude's tools
 * read are fresh every morning even when nobody opened the page.
 * Default-on; opt out via NEXUS_ENABLE_REPLENISHMENT_RECOMPUTE_CRON=0.
 * Through lib/cron/clustered.ts: once per tick, once per business.
 */

import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { recomputeStoredRecommendations } from '../services/replenishment/suggestions.service.js'
import { recheckSupplyNow } from '../services/supply/supply-change.service.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

export async function runReplenishmentRecomputeOnce(): Promise<void> {
  try {
    await recordCronRun('replenishment-recompute', async () => {
      const r = await recomputeStoredRecommendations()
      // FBA v3 FB-4 — every SKU of the business rechecked: supply.status_changed for the ones that moved (never throws).
      const changed = await recheckSupplyNow(null, 'recompute')
      return `${r.stored} of ${r.products} suggestion(s) stored; ${changed} supply change(s)`
    })
  } catch (err) {
    logger.error('replenishment-recompute cron: failure', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function startReplenishmentRecomputeCron(): void {
  if (scheduledTask) {
    logger.warn('replenishment-recompute cron already started — skipping')
    return
  }
  const schedule = process.env.NEXUS_REPLENISHMENT_RECOMPUTE_SCHEDULE ?? '30 4 * * *'
  if (!cron.validate(schedule)) {
    logger.error('replenishment-recompute cron: invalid schedule', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => { await runReplenishmentRecomputeOnce() })
  logger.info('replenishment-recompute cron: scheduled', { schedule })
}

export function stopReplenishmentRecomputeCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}
