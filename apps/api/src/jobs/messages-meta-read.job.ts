/**
 * Messages, every 5 minutes, per business: reads the chats of the Facebook Page and of the Instagram account that this business chose
 * (services/messages/sources/meta-read.ts). It only reads: nothing is sent and nothing is marked as read at Meta. A business without such an
 * account costs one small question to our own database. NEXUS_ENABLE_META_MESSAGES_READ=0 stops it; each run asks the line again.
 *
 * A run in which an account could not be read ends FAILED: the health of the job tells it, and the account shows why. An account that must be
 * connected again, or whose key lacks the right, is a person's step and no fault: the line counts it.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { metaReadOn, syncAllMeta } from '../services/messages/sources/meta-read.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesMetaRead(): Promise<void> {
  try {
    await recordCronRun('messages-meta-read', async () => {
      if (!metaReadOn()) return 'switched off: nothing was read'
      const run = await syncAllMeta()
      if (run.skipped) return 'the run before is still busy'
      const line = `accounts=${run.accounts} read=${run.read} more=${run.more} connect_again=${run.connectAgain} off=${run.off} waits=${run.waits} failed=${run.failed} chats=${run.chats} messages=${run.messages}`
      if (run.failed) throw new Error(`Chats at Meta could not be read completely: ${line}`)
      return line
    })
  } catch (error) {
    logger.error('messages-meta-read: failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMessagesMetaReadCron(): void {
  if (task) return
  // Two minutes after the read of eBay: the two never start in the same second.
  task = cron.schedule('2-59/5 * * * *', async () => { await runMessagesMetaRead() })
  logger.info('messages-meta-read cron: scheduled')
}
