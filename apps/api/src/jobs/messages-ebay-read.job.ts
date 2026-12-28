/**
 * Messages, every 5 minutes, per business: reads eBay's conversations of every connected account
 * (services/messages/sources/ebay-read.ts). It only reads: nothing is sent and nothing is marked as read at eBay. Starts
 * only with NEXUS_ENABLE_EBAY_MESSAGES_READ=1, and each run asks the switch again.
 *
 * A run in which an account could not be read ends FAILED: the health of the job tells it, and the account shows why.
 * An account that must be connected again is the Owner's step, not a fault: the line counts it.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { ebayReadOn, syncAllEbay } from '../services/messages/sources/ebay-read.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesEbayRead(): Promise<void> {
  try {
    await recordCronRun('messages-ebay-read', async () => {
      if (!ebayReadOn()) return 'switched off: nothing was read'
      const run = await syncAllEbay()
      if (run.skipped) return 'the run before is still busy'
      const line = `accounts=${run.accounts} read=${run.read} more=${run.more} connect_again=${run.connectAgain} off=${run.off} failed=${run.failed} chats=${run.chats} messages=${run.messages} listed: buyers=${run.listed.people} buyers_newest=${run.listed.newest} notices=${run.listed.notices}`
      if (run.failed) throw new Error(`eBay messages could not be read completely: ${line}`)
      return line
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
