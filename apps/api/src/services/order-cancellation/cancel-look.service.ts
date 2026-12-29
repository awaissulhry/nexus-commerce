/**
 * Reads the answer of every cancel that is still open at a channel, for the business in context (the job runs it every
 * minute: jobs/channel-cancel-look.job.ts). It only reads at the channel: no cancel ever leaves from here.
 *
 *   cancelled there   → Nexus cancels the order too and puts the goods back
 *   refused there     → the try is over, the parcel may go, and the owners are told with the channel's words
 *   not done yet      → looked at again later, less and less often; after a time that is too long for this channel nobody
 *                       knows any more, and a person looks
 *   a dead press      → a process that ended while it asked: nobody knows. Never asked again.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { raiseChannelAlert } from '../cx/channel-alerts.service.js'
import { lookAtTry, notSureAnswer } from './cancel-ask.js'
import { cancelHere, type CancelledHere, channelWords } from './cancel-order.service.js'
import { ASKING_DEAD_MS, CLOSED_FOR_CANCEL, closeTry, noteTry, TRY_SELECT, type CancelAnswer, type CancelChannel } from './cancel-tries.js'
import { doorOf } from './channel-cancel.js'

const HOUR = 3_600_000
/** An answer that takes longer than this does not come. eBay waits up to 10 days for a buyer to say that the money is back. */
const TOO_LONG: Record<string, number> = { AMAZON: 6 * HOUR, SHOPIFY: HOUR, EBAY: 10 * 24 * HOUR }
const AT_ONCE = 50

export interface LookSummary { looked: number; cancelled: number; refused: number; waiting: number; unsure: number }

export async function lookAtOpenCancels(now = new Date()): Promise<LookSummary> {
  const sum: LookSummary = { looked: 0, cancelled: 0, refused: 0, waiting: 0, unsure: 0 }
  const due = await prisma.channelCancel.findMany({
    where: { openOrderId: { not: null }, OR: [{ state: 'ASKING', askedAt: { lt: new Date(now.getTime() - ASKING_DEAD_MS) } }, { state: { not: 'ASKING' }, lookAgainAt: { lte: now } }] },
    orderBy: { askedAt: 'asc' }, take: AT_ONCE,
    select: { ...TRY_SELECT, order: { select: { id: true, status: true, channel: true, channelOrderId: true, marketplace: true } } },
  })
  for (const { order, ...open } of due) {
    sum.looked++
    try {
      const name = channelWords(open.channel)
      let answer: CancelAnswer
      if (order.status === 'CANCELLED') { await closeTry(order.id, now); sum.cancelled++; continue }
      if (open.state === 'ASKING') { answer = notSureAnswer(name); await noteTry(open.id, answer, { now }) }
      else if (open.state === 'CANCELLED') answer = { state: 'CANCELLED', ref: open.channelRef, words: null }
      else {
        // An account that cannot be found any more is no answer: it is tried again, until it took too long.
        const door = await doorOf({ id: order.id, channel: open.channel as CancelChannel, channelOrderId: order.channelOrderId, marketplace: order.marketplace }, open.reason).catch(() => null)
        answer = door ? await lookAtTry(door, open) : { state: open.state as 'ASKED' | 'NOT_SURE', ref: null, words: open.channelWords }
        if (!door) await noteTry(open.id, answer, { looked: true, now })
        if (answer.state === 'ASKED' && now.getTime() - open.askedAt.getTime() > (TOO_LONG[open.channel] ?? HOUR)) { answer = notSureAnswer(name); await noteTry(open.id, answer, { now }) }
      }
      const about = { entityType: 'Order', entityId: order.id, href: `/orders/${order.id}`, meta: { channel: open.channel, channelOrderId: order.channelOrderId } }
      if (answer.state === 'CANCELLED') {
        const ack = { ok: true, channel: open.channel as CancelChannel, channelOrderId: order.channelOrderId, ackRef: answer.ref, dryRun: false, state: 'CANCELLED' as const }
        const done: CancelledHere = CLOSED_FOR_CANCEL.includes(order.status) ? { ok: false, status: order.status } : await cancelHere(order.id, order.status, { reason: open.reason, channel: open.channel, channelAck: ack, actor: open.askedBy })
        if (done.ok) { sum.cancelled++; continue }
        const status = (await prisma.order.findUnique({ where: { id: order.id }, select: { status: true } }))?.status
        // It moved while it was read: the next look, a minute later, sees it as it is.
        if (!(done.ok === false && done.stop) && status && !CLOSED_FOR_CANCEL.includes(status)) continue
        await closeTry(order.id, now)
        await raiseChannelAlert({ kind: 'channel-cancel-answer', severity: 'danger', title: `${name} cancelled order ${order.channelOrderId}, but its parcel has left`, body: 'Stop the parcel at the carrier, or wait until it comes back. Nexus changed nothing.', ...about })
      } else if (answer.state === 'REFUSED') {
        sum.refused++
        await raiseChannelAlert({ kind: 'channel-cancel-answer', severity: 'danger', title: `${name} did not cancel order ${order.channelOrderId}`, body: `${answer.words ?? ''} The order stands and must ship, or try the cancel again.`.trim(), ...about })
      } else if (answer.state === 'NOT_SURE') {
        sum.unsure++
        if (open.state !== 'NOT_SURE') await raiseChannelAlert({ kind: 'channel-cancel-answer', severity: 'danger', title: `Not sure if ${name} cancelled order ${order.channelOrderId}`, body: `Look at the order on ${name}, then say Yes or No in Nexus. Its parcel stands still until then.`, ...about })
      } else sum.waiting++
    } catch (error) {
      logger.error('channel-cancel-look: one order could not be read', { orderId: order.id, channel: open.channel, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return sum
}
