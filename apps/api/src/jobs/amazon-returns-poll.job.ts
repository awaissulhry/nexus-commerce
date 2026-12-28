/**
 * R4.3 — Amazon returns report poller cron.
 *
 * Default schedule: every hour, every market of every active account.
 * GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE (orders we ship) for the
 * past 45 days each time: it lists by the day of the request, and the
 * arrival and the refunded amount come later on the same line.
 * GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA (Amazon ships, a mirror)
 * every 6 hours for the past 31: Amazon makes an account's reports one
 * after the other. Idempotency lives in the ingest service; re-polling
 * is always safe. After the read, Amazon's money records close refunds
 * that wait to be paid in Seller Central (settle-refund.service.ts).
 *
 * Default-OFF in development. Flip
 * NEXUS_ENABLE_AMAZON_RETURNS_POLL=1 to enable; the wiring lives in
 * apps/api/src/index.ts.
 *
 * Hourly is the right cadence because:
 *   - Amazon's report-generation latency is 5-30 minutes; tighter
 *     polling burns the SP-API report quota with no fresher data.
 *   - Operators want returns visible same-day, not same-minute —
 *     these aren't channel webhooks, they're back-office sweeps.
 */

import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { pollAmazonReturns } from '../services/amazon-returns/ingest.service.js'
import { settleAmazonRefundsFromRecords } from '../services/refunds/settle-refund.service.js'
import { recordCronRun } from '../utils/cron-observability.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

async function runPollSweep(): Promise<void> {
  const startedAt = Date.now()
  await recordCronRun('amazon-returns-poll', async () => {
    const result = await pollAmazonReturns({ fba: new Date().getUTCHours() % 6 === 0, fbaHoursBack: 31 })
    const settled = await settleAmazonRefundsFromRecords()
    logger.info('amazon-returns cron: tick complete', {
      durationMs: Date.now() - startedAt,
      ...result,
    })
    const dropped = (by: Record<string, number>) => Object.entries(by).map(([why, n]) => `${why} ${n}`).join(', ')
    return `markets=${result.markets.join(',')} fbmLines=${result.fbmRowsScanned} fbmCreated=${result.fbmCreated} fbmUpdated=${result.fbmUpdated} fbmDup=${result.fbmDuplicate} fbmFailed=${result.fbmFailed} fbmDropped=${result.fbmNoLines}${result.fbmNoLines ? ` (${dropped(result.fbmDropped)})` : ''} `
      + `fbaLines=${result.fbaRowsScanned} fbaCreated=${result.fbaCreated} fbaUpdated=${result.fbaUpdated} fbaDup=${result.fbaDuplicate} fbaFailed=${result.fbaFailed} fbaDropped=${result.fbaNoLines}${result.fbaNoLines ? ` (${dropped(result.fbaDropped)})` : ''} `
      + `refundsWaiting=${settled.open} refundsClosed=${settled.settled}`
  }).catch((err) => {
    logger.error('amazon-returns cron: failure', {
      durationMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    })
  })
}

export function startAmazonReturnsPollCron(): void {
  if (scheduledTask) {
    logger.warn('amazon-returns cron already started — skipping')
    return
  }
  if (process.env.NEXUS_ENABLE_AMAZON_RETURNS_POLL !== '1') {
    logger.info('amazon-returns cron: disabled (set NEXUS_ENABLE_AMAZON_RETURNS_POLL=1 to enable)')
    return
  }
  // Top of every hour by default. Off-by-one minute if other crons
  // already cluster at :00 — bump via env if needed.
  const schedule = process.env.NEXUS_AMAZON_RETURNS_POLL_SCHEDULE ?? '0 * * * *'
  if (!cron.validate(schedule)) {
    logger.error('amazon-returns cron: invalid schedule expression', { schedule })
    return
  }
  scheduledTask = cron.schedule(schedule, async () => {
    await runPollSweep()
  })
  logger.info('amazon-returns cron: scheduled', { schedule })
}

export function stopAmazonReturnsPollCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

export function getAmazonReturnsPollCronStatus(): {
  enabled: boolean
  scheduled: boolean
  schedule: string | null
} {
  return {
    enabled: process.env.NEXUS_ENABLE_AMAZON_RETURNS_POLL === '1',
    scheduled: scheduledTask !== null,
    schedule: process.env.NEXUS_AMAZON_RETURNS_POLL_SCHEDULE ?? '0 * * * *',
  }
}

export { runPollSweep }
