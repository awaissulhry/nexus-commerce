/**
 * FBA automation (visual pass B5b) — the daily run's clock. Every 15 minutes, per business (lib/cron/clustered.ts): the
 * kill switch and the business level first, then — once Rome time is at or past BrandSettings.fbaAutoRunAt (default 02:00) —
 * each rule switched on runs once that Rome day (services/fba-automation/run.service.ts; the run row's dedupeKey makes a
 * second tick or a lost lease harmless). Undecided cards past their day expire; runs older than 90 days go.
 *
 * Off unless NEXUS_ENABLE_FBA_AUTOMATION_CRON=1 (the server's kill switch; catalog N18 reads the same flag as the level's
 * ceiling). The run never calls Amazon and never writes an FBA quantity.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { fbaAutomationTick } from '../services/fba-automation/run.service.js'

export const FBA_AUTOMATION_SCHEDULE = '*/15 * * * *'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

/** The env switch: only "1" turns the cron on. */
export const fbaAutomationCronEnabled = (env: NodeJS.ProcessEnv = process.env) => env.NEXUS_ENABLE_FBA_AUTOMATION_CRON === '1'

export async function runFbaAutomationTickOnce(now = new Date()): Promise<void> {
  try {
    await recordCronRun('fba-automation', async () => fbaAutomationTick(now))
  } catch (err) {
    logger.error('fba-automation cron: failure', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function startFbaAutomationCron(): boolean {
  if (!fbaAutomationCronEnabled()) {
    logger.info('fba-automation cron: off (NEXUS_ENABLE_FBA_AUTOMATION_CRON is not 1)')
    return false
  }
  if (scheduledTask) {
    logger.warn('fba-automation cron already started — skipping')
    return true
  }
  scheduledTask = cron.schedule(FBA_AUTOMATION_SCHEDULE, async () => { await runFbaAutomationTickOnce() })
  logger.info('fba-automation cron: scheduled', { schedule: FBA_AUTOMATION_SCHEDULE })
  return true
}

export function stopFbaAutomationCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}
