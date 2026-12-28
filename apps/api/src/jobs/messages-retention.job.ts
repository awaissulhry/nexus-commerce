/**
 * Messages, nightly at 03:20 UTC, per business: takes the person (name, address, phone, e-mail, files) out of every chat
 * whose time is over — Amazon 30 days after the delivery, the others after the months in Messages › Settings. The words stay
 * without the person. Starts only with NEXUS_ENABLE_MESSAGES=1.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { purgeDue } from '../services/messages/thread-store.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesRetention(): Promise<void> {
  try {
    await recordCronRun('messages-retention', async () => {
      const { purged } = await purgeDue()
      return `purged=${purged}`
    })
  } catch (error) {
    logger.error('messages-retention: failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMessagesRetentionCron(): void {
  if (task) return
  task = cron.schedule('20 3 * * *', async () => { await runMessagesRetention() })
  logger.info('messages-retention cron: scheduled')
}
