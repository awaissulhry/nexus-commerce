/**
 * Asks a channel once more for an order that Nexus could not take in (store.ts), and writes it through the normal door of that
 * channel: the same reader, the same writer, so the stock, the notices and the buyer are treated as for any other order. That door
 * writes the row again when it fails; here the row closes when the order is in.
 *
 *   by itself   every minute, the rows whose pause is over (jobs/channel-cancel-look.job.ts). The pause grows with the wait: 2 minutes
 *               at first, once a day after a day. It ends only when the order is in, or when a person did it by hand.
 *   a person    "Try again" in Orders › Needs you: at once.
 *
 * Shopify sends an order only once and Nexus has no reader for one order of it: its stored message is run again (inbound ledger).
 */
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { hasNumber, noteNotTaken, pauseAfter, reasonOf, settleArrived, settleNotTaken, type ShopChannel } from './store.js'

/** IN = it is in Nexus now · STILL = read, and it cannot be written · NO_ANSWER = the channel gave no answer · CANNOT = there is nothing to ask */
export interface AgainAnswer { state: 'IN' | 'STILL' | 'NO_ANSWER' | 'CANNOT'; words: string }
class NoAnswer extends Error {}
class Cannot extends Error {}

/** What the channel sent, read now. A failure here is no fault of the order. */
async function read<T>(name: string, work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) {
    if (error instanceof Cannot) throw error
    logger.info('orders-not-taken: the channel gave no answer', { channel: name, error: error instanceof Error ? error.name : 'unknown' })
    throw new NoAnswer(`${name} did not answer. Nexus tries again by itself.`)
  }
}

const DOORS: Record<ShopChannel, (row: { channelOrderId: string; connectionId: string | null; eventId: string | null }) => Promise<void>> = {
  async AMAZON(row) {
    const { amazonOrdersService } = await import('../../amazon-orders.service.js')
    const found = await read('Amazon', () => amazonOrdersService.readOne(row.channelOrderId, row.connectionId))
    if (!found) throw new Cannot('Amazon does not know this order any more.')
    try { await amazonOrdersService.takeOne(found.raw, found.accountId) } catch (error) {
      await noteNotTaken({ channel: 'AMAZON', connectionId: found.accountId, channelOrderId: row.channelOrderId, reason: reasonOf(error) })
      throw error
    }
  },
  async EBAY(row) {
    if (!row.connectionId) throw new Cannot('The eBay account of this order is not connected any more.')
    const [{ fetchEbayOrderById }, { ingestEbayOrder }] = [await import('../../ebay-orders.service.js'), await import('../../ebay-order-writer.js')]
    const raw = await read('eBay', () => fetchEbayOrderById(row.connectionId!, row.channelOrderId).catch((error: { reason?: string }) => {
      if (error?.reason === 'not_found') throw new Cannot('eBay does not know this order any more.')
      throw error
    }))
    await ingestEbayOrder(raw, row.connectionId, { actor: 'orders-not-taken' })
  },
  async ETSY(row) {
    if (!row.connectionId) throw new Cannot('The Etsy account of this order is not connected any more.')
    const [{ pullEtsyReceipt }, ingest] = [await import('../../etsy/receipts.service.js'), await import('../../etsy/receipt-ingest.js')]
    const { raw, binding } = await read('Etsy', async () => ({ binding: await ingest.etsyIngestBinding(row.connectionId!), raw: await pullEtsyReceipt(row.connectionId!, row.channelOrderId) }))
    if (!raw) throw new Cannot('Etsy does not know this order any more.')
    const outcome = await ingest.ingestEtsyReceipt({ connectionId: row.connectionId, raw, binding, source: 'replay', expectedReceiptId: row.channelOrderId })
    if (outcome.kind === 'receipt_refused') throw new Error(outcome.refusal.message)
    if (outcome.kind === 'refused') throw new NoAnswer(outcome.message)
    if (outcome.kind === 'skipped') throw new Cannot('It was bought before Nexus began to read the orders of this shop.')
  },
  async SHOPIFY(row) {
    const event = row.eventId ? await prisma.webhookEvent.findUnique({ where: { id: row.eventId }, select: { status: true, archivedAt: true } }) : null
    if (!event || event.archivedAt) throw new Cannot('Shopify sends an order only once, and Nexus does not keep that message any more. Open it in Shopify.')
    const [{ replayInbound }, { claimInbound, runWithInboundClaim }, { inboundHandlerFor }] = [await import('../../cx/ingress/ledger.js'), await import('../../cx/ingress/claims.js'), await import('../../cx/ingress/handlers.js')]
    // A message that was given up gets a new set of tries; one that still has some is only run now.
    const again = await replayInbound({ id: row.eventId!, workspaceId: workspaceIdForQuery() })
    if (!again.ok && again.reason !== 'already_pending') throw new Cannot('Nexus cannot read the message of this order again. Open it in Shopify.')
    const claim = await claimInbound(row.eventId!)
    if (!claim) throw new NoAnswer('Nexus is reading it at this moment.')
    await runWithInboundClaim(claim, async (stored, signal) => {
      const handler = await inboundHandlerFor(stored.channel, stored.eventType)
      if (!handler) throw new Error('no reader for this message')
      await handler(stored.payload, { connectionId: stored.connectionId, eventType: stored.eventType, channel: stored.channel, eventId: stored.id, signal })
    })
  },
}

/** Once more, now. null = the row is gone or closed: the order is in, or somebody did it by hand. */
export async function askAgain(id: string, now = new Date()): Promise<AgainAnswer | null> {
  const row = await prisma.orderNotTaken.findFirst({ where: { id, settledAt: null } })
  if (!row) return null
  const name = channelLabel(row.channel)
  if (!hasNumber(row.channelOrderId)) return { state: 'CANNOT', words: `${name} sent no number for it, so Nexus cannot ask for it. Look at the newest orders on ${name}.` }
  // The next pause begins now, so two runs at the same moment do not ask twice.
  const mine = await prisma.orderNotTaken.updateMany({ where: { id, settledAt: null, nextTryAt: row.nextTryAt }, data: { nextTryAt: pauseAfter(row.firstAt, now) } })
  if (mine.count !== 1) return { state: 'NO_ANSWER', words: 'Nexus is reading it at this moment.' }
  try {
    await DOORS[row.channel as ShopChannel](row)
  } catch (error) {
    if (error instanceof NoAnswer) return { state: 'NO_ANSWER', words: error.message }
    if (error instanceof Cannot) return { state: 'CANNOT', words: error.message }
    const left = await prisma.orderNotTaken.findFirst({ where: { id, settledAt: null }, select: { words: true } })
    return left ? { state: 'STILL', words: left.words } : { state: 'IN', words: 'The order is in now.' }
  }
  await settleNotTaken(row.channel as ShopChannel, row.channelOrderId)
  return { state: 'IN', words: 'The order is in now.' }
}

const PER_RUN = 10
/** Every minute, per business: the rows whose pause is over, the longest wait first. Without a row it asks no channel. */
export async function lookAtNotTaken(now = new Date()): Promise<{ asked: number; in: number }> {
  const arrived = await settleArrived(now)
  const due = await prisma.orderNotTaken.findMany({ where: { settledAt: null, nextTryAt: { lte: now } }, orderBy: [{ nextTryAt: 'asc' }, { id: 'asc' }], select: { id: true }, take: PER_RUN })
  let came = arrived
  for (const { id } of due) {
    try { if ((await askAgain(id, now))?.state === 'IN') came++ } catch (error) {
      logger.error('orders-not-taken: one order could not be asked for again', { id, error: error instanceof Error ? error.name : 'unknown' })
    }
  }
  return { asked: due.length, in: came }
}
