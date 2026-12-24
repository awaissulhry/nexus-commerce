/**
 * Messages, every 2 minutes, per business: plans the automatic messages of new orders and makes the drafts that are due
 * (services/messages/automation, it comes with "Automatic: drafts"); until then a run does nothing and says so. Starts only
 * with NEXUS_ENABLE_MESSAGE_AUTOMATION=1; sending by itself needs four more yeses (automation/runner.ts).
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesAutomation(): Promise<void> {
  try {
    await recordCronRun('messages-automation', async () => {
      return 'not built yet: nothing was planned'
    })
  } catch (error) {
    logger.error('messages-automation: failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMessagesAutomationCron(): void {
  if (task) return
  task = cron.schedule('*/2 * * * *', async () => { await runMessagesAutomation() })
  logger.info('messages-automation cron: scheduled')
}
