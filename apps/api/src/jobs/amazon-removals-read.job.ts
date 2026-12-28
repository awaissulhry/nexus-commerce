/**
 * Amazon's removal orders, once a night: only a read (services/fba-removal/ingest.service.ts). It never asks Amazon to take
 * pieces out, never writes a stock number and never writes to Amazon. Per business (lib/cron/clustered.ts: one replica per tick,
 * each business in its own context). Two lists per account; Amazon makes an account's lists one after the other, so it runs when
 * nobody waits for one. Recorded as CronRun 'amazon-removals-read'.
 *
 * Off unless NEXUS_ENABLE_AMAZON_REMOVALS_READ=1. Another time: NEXUS_AMAZON_REMOVALS_READ_SCHEDULE.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun, type CronHandlerResult } from '../utils/cron-observability.js'
import { readAmazonRemovals, removalReadSummary } from '../services/fba-removal/ingest.service.js'
import { AMAZON_REMOVALS_FLAG, AMAZON_REMOVALS_JOB } from '../services/fba-removal/names.js'

export const AMAZON_REMOVALS_READ_SCHEDULE_DEFAULT = '25 1 * * *'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

/** The switch: only "1" turns the read on. */
export const amazonRemovalsReadEnabled = (env: NodeJS.ProcessEnv = process.env) => env[AMAZON_REMOVALS_FLAG] === '1'

/** The read itself, in the business in context; off = nothing is asked. */
export async function amazonRemovalsRead(now: Date = new Date()): Promise<Exclude<CronHandlerResult, void | undefined>> {
  if (!amazonRemovalsReadEnabled()) return { summary: `off (${AMAZON_REMOVALS_FLAG} is not 1)`, cronStatus: 'NOT_CONFIGURED' }
  const result = await readAmazonRemovals(now)
  if (!result.accounts) return { summary: 'no Amazon account of its own', cronStatus: 'NOT_CONFIGURED' }
  // Not one list came: that is a failed night, not an empty one.
  if (result.problems.length && !result.orders && !result.parcels) throw new Error(result.problems[0])
  return { summary: removalReadSummary(result), cronStatus: result.problems.length ? 'PARTIAL' : 'SUCCESS' }
}

/** One tick. Does nothing, and leaves no row, while the switch is off. */
export async function runAmazonRemovalsReadOnce(now: Date = new Date()): Promise<void> {
  if (!amazonRemovalsReadEnabled()) return
  await recordCronRun(AMAZON_REMOVALS_JOB, () => amazonRemovalsRead(now)).catch((err) => {
    logger.error('amazon-removals-read cron: failure', { error: err instanceof Error ? err.message : String(err) })
  })
}

export function startAmazonRemovalsReadCron(): boolean {
  if (!amazonRemovalsReadEnabled()) {
    logger.info(`amazon-removals-read cron: off (${AMAZON_REMOVALS_FLAG} is not 1)`)
    return false
  }
  if (scheduledTask) return true
  const schedule = process.env.NEXUS_AMAZON_REMOVALS_READ_SCHEDULE ?? AMAZON_REMOVALS_READ_SCHEDULE_DEFAULT
  if (!cron.validate(schedule)) {
    logger.error('amazon-removals-read cron: invalid schedule', { schedule })
    return false
  }
  scheduledTask = cron.schedule(schedule, async () => { await runAmazonRemovalsReadOnce() })
  logger.info('amazon-removals-read cron: scheduled', { schedule })
  return true
}
