import { runProfileTimer } from '../lib/cron/workspace-timer.js'
/**
 * PO-Plus.6 — Recurring PO cron.
 *
 * Wakes every 5 min, picks PoSchedule rows where nextRunAt <= now
 * AND isActive=true, instantiates a fresh DRAFT PO from the linked
 * template, then advances nextRunAt by the cadence.
 *
 * Default-OFF behind NEXUS_ENABLE_SCHEDULED_PO=1 since auto-creating
 * POs has real downstream impact (supplier sees them on the next
 * Send transition). Operator opts in deliberately.
 *
 * Per-row failure: caught and logged, nothing of that turn is kept, so
 * the next tick tries it again; the cron continues through other rows.
 */

import { logger } from '../utils/logger.js'
import { runRepeatClock } from '../services/buying/repeat-orders.js'

const TICK_INTERVAL_MS = 5 * 60 * 1000

let cronTimer: NodeJS.Timeout | null = null

/** One tick (services/buying/repeat-orders.ts): one turn of a list makes one DRAFT, also when two servers tick at once. */
export const runScheduledPoOnce = (): Promise<string> => runRepeatClock()

export function startScheduledPoCron(): void {
  if (cronTimer) return
  if (process.env.NEXUS_ENABLE_SCHEDULED_PO !== '1') {
    logger.info(
      'scheduled-po: disabled (set NEXUS_ENABLE_SCHEDULED_PO=1 to enable)',
    )
    return
  }
  cronTimer = setInterval(() => { void runProfileTimer('scheduled-po', async () => {
    await (async () => {
      try {
        const summary = await runScheduledPoOnce()
        if (summary !== 'no schedules due') {
          logger.info(`scheduled-po: tick — ${summary}`)
        }
      } catch (err) {
        logger.warn(
          'scheduled-po: tick failed',
          { err: err instanceof Error ? err.message : String(err) },
        )
      }
    })()
  }, TICK_INTERVAL_MS) }, TICK_INTERVAL_MS)
  logger.info(`scheduled-po: cron started (interval ${TICK_INTERVAL_MS}ms)`)
}

export function stopScheduledPoCron(): void {
  if (cronTimer) {
    clearInterval(cronTimer)
    cronTimer = null
  }
}
