/**
 * Messages, every minute, per business: sends the queue missed, messages whose process died in the middle ("Not sure it went
 * out", never a second send), snoozes that ended, and messages of older releases without a chat. Starts only with
 * NEXUS_ENABLE_MESSAGES=1; with the routes shut (NEXUS_MESSAGES_LIVE_ROUTES) nothing it does reaches a buyer.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { messagesTick } from '../services/messages/send.service.js'
import { adoptOldMessages } from '../services/messages/thread-store.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runMessagesTick(): Promise<void> {
  try {
    await recordCronRun('messages-tick', async () => {
      const adopted = await adoptOldMessages(100)
      const { delivered, unsure, awake } = await messagesTick()
      return `delivered=${delivered} unsure=${unsure} awake=${awake} adopted=${adopted}`
    })
  } catch (error) {
    logger.error('messages-tick: failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startMessagesTickCron(): void {
  if (task) return
  task = cron.schedule('* * * * *', async () => { await runMessagesTick() })
  logger.info('messages-tick cron: scheduled')
}
