/**
 * Every minute, per business: reads what became of the cancels that a channel has not answered yet (Amazon answers minutes
 * later), and finishes them in Nexus. Reads only, and only orders somebody cancelled with the channel's switch on
 * (services/order-cancellation/cancel-look.service.ts). Without such an order it asks no channel.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { lookAtOpenCancels } from '../services/order-cancellation/cancel-look.service.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runChannelCancelLook(): Promise<void> {
  try {
    await recordCronRun('channel-cancel-look', async () => {
      const { looked, cancelled, refused, waiting, unsure } = await lookAtOpenCancels()
      return `looked=${looked} cancelled=${cancelled} refused=${refused} waiting=${waiting} unsure=${unsure}`
    })
  } catch (error) {
    logger.error('channel-cancel-look: failed', { error: error instanceof Error ? error.message : String(error) })
  }
}

export function startChannelCancelLookCron(): void {
  if (task) return
  task = cron.schedule('* * * * *', async () => { await runChannelCancelLook() })
  logger.info('channel-cancel-look cron: scheduled')
}
