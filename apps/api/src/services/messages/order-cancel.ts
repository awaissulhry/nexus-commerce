/**
 * Messages — "Cancel, reason buyer asked, and send the link" (eBay). The cancel is the one of the Orders page
 * (order-cancellation/cancel-order.service.ts); here only when it may be offered at all, and what its answer means for the
 * message behind it: a buyer never reads "we have cancelled it" while the channel does not know.
 *
 * That service cancels in Nexus FIRST and tells the channel after it. So with the channel's switch shut nothing may start
 * here; and when the channel says no, the message stays and a person finishes it on the channel's page.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { channelCancelMode } from '../order-cancellation/cancel-order.service.js'
import { mapReasonToEbay } from '../order-cancellation/ebay-cancel-reason.js'
import { amazonShips, hasLeft, loadPanelOrder, type PanelOrder } from './order-panel.js'

/** The words eBay's "the buyer asked for it" is chosen by. */
export const BUYER_ASKED = 'The buyer asked to cancel'

/** May Nexus cancel on this channel now? */
export const cancelIsLive = (channel: string): boolean => channel === 'EBAY' && channelCancelMode(channel).startsWith('live') && mapReasonToEbay(BUYER_ASKED) === 'BUYER_ASKED_CANCEL'

/** Why a message cannot cancel this order; null = it can (or the order is cancelled already: then only the words go). */
export function cancelProblem(order: PanelOrder | null): string | null {
  if (!order) return 'This chat has no order.'
  if (order.status === 'CANCELLED') return null
  if (order.channel !== 'EBAY') return 'Nexus can cancel with a message only on eBay. Cancel the order first, then send the message.'
  if (amazonShips(order)) return 'Amazon ships this order. It cannot be cancelled here.'
  if (hasLeft(order)) return 'The parcel has left. Offer a return.'
  return cancelIsLive(order.channel) ? null : 'Cancelling on eBay is switched off on this server. Cancel the order on eBay, then send the message.'
}

/** Cancels the order of a message that leaves now. Null = the channel has it; else why the message must not go out. */
export async function cancelForBuyer(orderId: string): Promise<string | null> {
  const order = await loadPanelOrder(orderId)
  const problem = cancelProblem(order)
  if (problem || order!.status === 'CANCELLED') return problem
  const { cancelOrder } = await import('../order-cancellation/cancel-order.service.js')
  const log = { warn: (...rest: unknown[]) => logger.warn('messages: a cancel', { orderId, words: rest.filter((x) => typeof x === 'string').join(' ') }), error: () => logger.error('messages: a cancel broke', { orderId }) }
  const answer = await cancelOrder(orderId, BUYER_ASKED, log)
  if (!answer.ok) return String((answer.body as { error?: unknown } | null)?.error ?? 'The order could not be cancelled.')
  const channel = (answer.body as { channelAck?: { ok: boolean; dryRun: boolean; error?: string } | null }).channelAck
  if (channel?.ok && !channel.dryRun) return null
  return `eBay did not take the cancel${channel?.error ? ` (${channel.error.slice(0, 200)})` : ''}. Nexus shows the order as cancelled. Cancel it on eBay now, then press “Send again”.`
}

/** For a test and the size card: the order as it stands now. */
export const orderIsCancelled = async (orderId: string): Promise<boolean> => (await prisma.order.count({ where: { id: orderId, status: 'CANCELLED' } })) === 1
