/**
 * Settings › Mail: "Nexus looks again by itself". Every 10 minutes, per business: while the lines (DNS) of a domain are not seen yet, the
 * mail service is asked again, for two weeks after the last press. Once a day it asks if a set-up that works still does. It reads and asks
 * for a check; it sends no mail and switches nothing on. Who pressed hears it on the bell when the lines are there.
 */
import cron from '../lib/cron/clustered.js'
import { mailSetupTick } from '../services/settings/mail/mail-watch.service.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'

let task: ReturnType<typeof cron.schedule> | null = null

export async function runMailSetup(): Promise<void> {
  try {
    await recordCronRun('mail-setup', async () => mailSetupTick())
  } catch (error) { logger.error('mail-setup: failed', { kind: error instanceof Error ? error.name : 'unknown' }) }
}

export function startMailSetupCron(): void {
  if (task) return
  task = cron.schedule('6,16,26,36,46,56 * * * *', async () => { await runMailSetup() })
  logger.info('mail-setup cron: scheduled')
}
