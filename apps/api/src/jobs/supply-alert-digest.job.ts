/**
 * FBA v3 FB-7 — the low-stock alerts' clock (design/fba-v3/X16AlertDigest, X15AlertSettings). Every 5 minutes, per
 * business (lib/cron/clustered.ts: one replica per tick, each business in its own context — hard rule 7):
 *   1. the e-mails and webhook POSTs quiet hours held go once quiet hours are over (20:00–07:30 Europe/Rome by default),
 *      one message per recipient; PENDING ones a stopped worker left are sent too;
 *   2. the daily digest, once the business's local time is at or past its digestAt (07:30 Europe/Rome by default) on one
 *      of its digestDays (Mon–Sat): one e-mail per recipient + one `supply.digest` webhook. Idempotent per business per
 *      day: the delivery table's unique key `digest:<dayKey>` (services/supply/supply-alert-sender.service.ts).
 *
 * Off unless NEXUS_ENABLE_SUPPLY_DIGEST_CRON=1 (default OFF). While it is off, nothing held by quiet hours is released
 * and no digest goes; the per-change alerts (bell, e-mail, webhook outside quiet hours) are sent by the supply listener
 * regardless. Override the schedule with NEXUS_SUPPLY_DIGEST_SCHEDULE. Never an Amazon call, a stock change or a PO.
 */
import cron from '../lib/cron/clustered.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { supplyAlertsTick } from '../services/supply/supply-alert-sender.service.js'

export const SUPPLY_DIGEST_SCHEDULE_DEFAULT = '*/5 * * * *'
export const SUPPLY_DIGEST_CRON_FLAG = 'NEXUS_ENABLE_SUPPLY_DIGEST_CRON'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null

/** The env switch: only "1" turns the cron on. */
export const supplyDigestCronEnabled = (env: NodeJS.ProcessEnv = process.env) => env[SUPPLY_DIGEST_CRON_FLAG] === '1'

export async function runSupplyDigestTickOnce(): Promise<void> {
  try {
    await recordCronRun('supply-digest', async () => supplyAlertsTick())
  } catch (err) {
    logger.error('supply-digest cron: failure', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function startSupplyDigestCron(): boolean {
  if (!supplyDigestCronEnabled()) {
    logger.info(`supply-digest cron: off (${SUPPLY_DIGEST_CRON_FLAG} is not 1)`)
    return false
  }
  if (scheduledTask) {
    logger.warn('supply-digest cron already started — skipping')
    return true
  }
  const schedule = process.env.NEXUS_SUPPLY_DIGEST_SCHEDULE ?? SUPPLY_DIGEST_SCHEDULE_DEFAULT
  if (!cron.validate(schedule)) {
    logger.error('supply-digest cron: invalid schedule', { schedule })
    return false
  }
  scheduledTask = cron.schedule(schedule, async () => { await runSupplyDigestTickOnce() })
  logger.info('supply-digest cron: scheduled', { schedule })
  return true
}

export function stopSupplyDigestCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}
