/**
 * R5.3 — failed-refund retry cron.
 *
 * Default schedule: hourly. Each tick walks Returns whose refund
 * failed or has no clear answer, filters to those past their
 * exponential-backoff window, and tries them again by the same door
 * as the first try. A refund without a clear answer is looked up at
 * the channel first and never sent blindly (retry.service.ts).
 * Outcomes accumulate in Refund + RefundAttempt rows so the audit
 * trail survives the restart.
 *
 * Default-OFF. Operators flip NEXUS_ENABLE_REFUND_RETRY=1 once the
 * channel adapters are confirmed live (eBay needs OAuth, Shopify needs
 * NEXUS_ENABLE_SHOPIFY_REFUND=true).
 */

import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { processRetryQueue } from '../services/refunds/retry.service.js'
import { recordCronRun } from '../utils/cron-observability.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

async function runRetrySweep(): Promise<void> {
  const startedAt = Date.now()
  await recordCronRun('refund-retry', async () => {
    const result = await processRetryQueue()
    logger.info('refund-retry cron: tick complete', {
      durationMs: Date.now() - startedAt,
      ...result,
    })
    return `scanned=${result.scanned} retried=${result.retried} succeeded=${result.succeeded} failed=${result.failed} givenUp=${result.givenUp}`
  }).catch((err) => {
    logger.error('refund-retry cron: failure', {
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    })
  })
}

export function startRefundRetryCron(): void {
  if (scheduledTask) {
    logger.warn('refund-retry cron already started — skipping')
    return
  }
  if (process.env.NEXUS_ENABLE_REFUND_RETRY !== '1') {
    logger.info('refund-retry cron: disabled (set NEXUS_ENABLE_REFUND_RETRY=1 to enable)')
    return
  }
  // 5 past the hour to dodge other on-the-hour crons clustering.
  const schedule = process.env.NEXUS_REFUND_RETRY_SCHEDULE ?? '5 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('refund-retry cron: invalid schedule expression', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await runRetrySweep()
  })
  logger.info('refund-retry cron: scheduled', { schedule })
}

export function stopRefundRetryCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getRefundRetryCronStatus(): {
  enabled: boolean
  scheduled: boolean
  schedule: string | null
} {
  return {
    enabled: process.env.NEXUS_ENABLE_REFUND_RETRY === '1',
    scheduled: scheduledTask !== null,
    schedule: process.env.NEXUS_REFUND_RETRY_SCHEDULE ?? '5 * * * *',
  }
}

export { runRetrySweep }
