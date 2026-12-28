/**
 * Every minute, per business: reads what became of the cancels that a channel has not answered yet (Amazon answers minutes
 * later), and finishes them in Nexus. Reads only, and only orders somebody cancelled with the channel's switch on
 * (services/order-cancellation/cancel-look.service.ts). Without such an order it asks no channel.
 *
 * The same run looks at a change of a size that Shopify gave no clear answer to (services/orders/change-size/): reads only too. And
 * it asks for the orders again that a channel sent and Nexus could not take in (services/orders/not-taken/): one failing look never
 * stops the others.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { lookAtOpenCancels } from '../services/order-cancellation/cancel-look.service.js'
import { lookAtOpenChanges } from '../services/orders/change-size/change-size.service.js'
import { lookAtNotTaken } from '../services/orders/not-taken/again.js'

let task: ReturnType<typeof cron.schedule> | null = null

/** One run for the business in context. Exported so a test can run it without a scheduler. */
export async function runChannelCancelLook(): Promise<void> {
  try {
    await recordCronRun('channel-cancel-look', async () => {
      const said: string[] = []
      const failed: unknown[] = []
      const look = async (work: () => Promise<string>) => { try { said.push(await work()) } catch (error) { failed.push(error) } }
      await look(async () => { const { looked, cancelled, refused, waiting, unsure } = await lookAtOpenCancels(); return `looked=${looked} cancelled=${cancelled} refused=${refused} waiting=${waiting} unsure=${unsure}` })
      await look(async () => { const sizes = await lookAtOpenChanges(); return `sizes=${sizes.looked}/${sizes.settled}` })
      await look(async () => { const orders = await lookAtNotTaken(); return `notTaken=${orders.asked}/${orders.in}` })
      if (failed.length) throw failed[0]
      return said.join(' ')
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
