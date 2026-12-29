/**
 * Each hour at :25: open orders of our own shop without a ship-by day get one, by the rule a new order gets it by (the day of the
 * order + 1 working day, services/fulfillment/ship-by.ts). They are orders from before that rule, or whose import was cut. Until then the
 * Outbound pages could not say that they are late. No channel is asked, no order that has a day is touched, and nobody has to press.
 *
 * On by itself; NEXUS_ENABLE_SHIP_BY_FILL=0 stops it. An hour with nothing to do is one look into the database.
 */
import cron from '../lib/cron/clustered.js'
import { runShipByBackfill } from '../services/fulfillment/ship-by-backfill.service.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import prisma from '../db.js'

export const SHIP_BY_FILL_JOB = 'ship-by-fill'
const AT_ONCE = 500
let scheduledTask: ReturnType<typeof cron.schedule> | null = null

/** How many orders got a day. */
export async function fillShipBy(): Promise<number> {
  if (process.env.NEXUS_ENABLE_SHIP_BY_FILL === '0') return 0
  const missing = await prisma.order.count({ where: { channel: 'SHOPIFY', shipByDate: null, shippedAt: null, cancelledAt: null, deletedAt: null, purchaseDate: { not: null }, status: { in: ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED', 'ON_HOLD', 'AWAITING_PAYMENT'] } } })
  if (!missing) return 0
  let filled = 0
  await recordCronRun(SHIP_BY_FILL_JOB, async () => {
    const done = await runShipByBackfill({ dryRun: false, since: null, channel: 'SHOPIFY', limit: AT_ONCE, onlyMissing: true }, null)
    filled = done.changed
    return `scanned=${done.scanned} filled=${done.changed} more=${done.hasMore}`
  })
  return filled
}

export function startShipByFillCron(): void {
  if (scheduledTask) return
  scheduledTask = cron.schedule('25 * * * *', async () => {
    await fillShipBy().catch((error) => logger.error('ship-by-fill cron: failure', { error: error instanceof Error ? error.message : String(error) }))
  })
}
export function stopShipByFillCron(): void {
  scheduledTask?.stop()
  scheduledTask = null
}
