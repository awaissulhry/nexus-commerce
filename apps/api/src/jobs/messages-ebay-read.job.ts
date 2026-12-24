/**
 * Messages, every 5 minutes, per business: reads eBay's conversations of every connected account. The reading itself is
 * services/messages/sources/ebay-read.ts (it comes with "eBay read"); until then a run reads nothing and says so. Starts only
 * with NEXUS_ENABLE_EBAY_MESSAGES_READ=1.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesEbayRead(): Promise<void> {
  try {
    await recordCronRun('messages-ebay-read', async () => {
      return 'not built yet: nothing was read'
    })
  } catch (error) {
    logger.error('messages-ebay-read: failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMessagesEbayReadCron(): void {
  if (task) return
  task = cron.schedule('*/5 * * * *', async () => { await runMessagesEbayRead() })
  logger.info('messages-ebay-read cron: scheduled')
}
