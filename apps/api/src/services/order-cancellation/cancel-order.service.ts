/**
 * MCP full control 07 O10 — an operator's order cancel (O.48 / O.50), moved out of routes/orders.routes.ts so the Orders page,
 * Messages and Claude's `cancel-order` cancel one way.
 *
 * In order: the order is read; refused when cancelled already, too far (shipped, partly shipped, delivered, returned,
 * refunded), Amazon-fulfilled, or an Amazon market with no known id. Then:
 *
 *   the channel's switch is ON (NEXUS_ENABLE_{AMAZON,EBAY,SHOPIFY}_ORDER_CANCEL): the channel is asked FIRST (since
 *     2026-12-24 for all three; before, Nexus cancelled first and nobody read the answer of Amazon). It has cancelled the
 *     order → Nexus cancels it too and puts the goods back. It has the cancel but is not done → 202, nothing changes here,
 *     and the job reads the answer (cancel-look.service.ts). Refused, or no clear answer → 409 with the words.
 *   the switch is OFF, or the channel has no cancel: Nexus cancels the order only here, and says so.
 *
 * The write in Nexus is a compare-and-swap on the order's status (a channel sync or a second cancel in between wins, and
 * nothing runs), then the cascade (void parcels, restore stock). It runs in the caller's business.
 *
 * A parcel that has left stops every cancel, whoever asks, also while the order still says "to ship" (`parcelStop`): asked before
 * the channel is, and again under the lock that the ship step takes, so of "it left" and "cancel it" one comes first.
 */

import { EBAY_REASON_NEEDED, mapReasonToEbay } from './ebay-cancel-reason.js'
import prisma from '../../db.js'
import { amazonFulfilledRefusal } from '../fulfillment/amazon-fulfilled-order.js'
import { AnswerReply, answered, type RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import { cancelAtChannel, cancelIsOn, cancelSwitchOf, isCancelChannel, type ChannelCancelResult } from './channel-cancel.js'
import { lockOrderAndParcels } from '../fulfillment/order-lock.js'
import { putPiecesBack, StepRefused, takeAsShipped, wentView, type WentView } from './cancelled-but-shipped.js'
import { CLOSED_FOR_CANCEL, closeTry, LIVE_PARCELS, noteTry, openTry, PARCEL_STOP_WORDS, parcelStop, triesOf, type CancelTry, type ParcelStop } from './cancel-tries.js'

const CHANNEL_WORDS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
export const channelWords = (channel: string): string => CHANNEL_WORDS[channel] ?? channel

/** What each channel does with a cancel that it takes. True for a switch that is on; the same words for a person and for a tool. */
const WHEN_ON = {
  AMAZON: { title: 'Amazon is asked first.', words: 'Its answer takes some minutes. Nexus cancels only when Amazon has cancelled the order, and tells you. Amazon settles the money with the buyer.' },
  EBAY: { title: 'eBay is asked first.', words: 'Nexus cancels only when eBay has cancelled the order. eBay pays the buyer back.' },
  SHOPIFY: { title: 'Shopify is asked first.', words: 'Shopify cancels the order, pays the buyer back everything they paid, puts the goods back into its stock and writes to the buyer. Nexus cancels only when Shopify has done it.' },
} as const

/** Whether each channel's cancel is live or a dry run, and what a live one does, in one line for a preview. */
export function channelCancelMode(channel: string): string {
  if (!isCancelChannel(channel)) return `Nexus only: ${channel} orders have no channel cancel`
  return cancelIsOn(channel) ? `live: ${WHEN_ON[channel].title} ${WHEN_ON[channel].words}` : `dry run: ${channelWords(channel)} is not told (${cancelSwitchOf(channel)} off)`
}

/** What a cancel of this order does to the channel NOW, for the window before the press. `told` false = a person has to do it there. */
export interface CancelInfo { channel: string; told: boolean; title: string; words: string }
export function cancelInfoOf(channel: string): CancelInfo {
  if (channel === 'MANUAL') return { channel, told: true, title: 'This order is only in Nexus.', words: 'No channel has to know.' }
  if (isCancelChannel(channel) && cancelIsOn(channel)) return { channel, told: true, ...WHEN_ON[channel] }
  const name = channelWords(channel)
  return { channel, told: false, title: `${name} is NOT told.`, words: `Nexus cancels the order only here. Cancel it on ${name} too: else the buyer still waits for the parcel.` }
}

/** One try, as a person reads it. */
export interface CancelTryView { id: string; state: 'ASKED' | 'NOT_SURE' | 'REFUSED' | 'CANCELLED'; words: string; reason: string; channelWords: string | null; askedAt: string; settledAt: string | null; open: boolean }
export function tryView(row: CancelTry): CancelTryView {
  const name = channelWords(row.channel)
  const state = row.state === 'ASKING' ? 'ASKED' : row.state as CancelTryView['state']
  const by = row.settledBy ? 'A person said so.' : ''
  const words = {
    ASKED: `${name} was asked to cancel it. The answer is not there yet.`, NOT_SURE: `Nobody knows if ${name} took the cancel.`,
    REFUSED: `${name} did not cancel it. ${by}`.trim(), CANCELLED: `${name} cancelled it. ${by}`.trim(),
  }[state]
  return { id: row.id, state, words, reason: row.reason, channelWords: row.channelWords, askedAt: row.askedAt.toISOString(), settledAt: row.settledAt?.toISOString() ?? null, open: state === 'ASKED' || state === 'NOT_SURE' }
}

/** GET /api/orders/:id/cancel; null = no such order. */
export async function cancelInfo(id: string): Promise<(CancelInfo & { tries: CancelTryView[]; /** Cancelled here, but the channel says it shipped: what the question asks. */ went: WentView | null }) | null> {
  const [order, tries, went] = await Promise.all([prisma.order.findUnique({ where: { id }, select: { channel: true } }), triesOf(id), wentView(id)])
  return order && { ...cancelInfoOf(String(order.channel)), tries: tries.map(tryView), went }
}

export type CancelledHere = { ok: true; order: unknown; cleanup: Awaited<ReturnType<typeof import('./index.js').handleOrderCancelled>> } | { ok: false; status: string | null; /** A parcel stops it: nothing was written. */ stop?: ParcelStop }

/**
 * The order becomes cancelled in Nexus: compare-and-swap on the status that was read, then the cascade (parcels voided, goods
 * back), then a line in the history. With `channelAck.ok` the channel has cancelled it already: when its own news was faster
 * and the order is cancelled here, that is what was asked. A parcel that left stops it all the same: the order stays, and the
 * caller says so. A label that is being bought does not, once the channel has cancelled.
 */
export async function cancelHere(id: string, from: string, more: { reason: string; channel: string; channelAck: ChannelCancelResult | null; actor: string | null }): Promise<CancelledHere> {
  const byChannel = !!more.channelAck?.ok && !more.channelAck.dryRun
  const swapped = await prisma.$transaction(async (tx) => {
    await lockOrderAndParcels(tx, id)
    const stop = parcelStop(await tx.shipment.findMany({ where: { ...LIVE_PARCELS.where, orderId: id }, select: LIVE_PARCELS.select }))
    if (stop === 'LEFT' || (stop && !byChannel)) return stop
    return (await tx.order.updateMany({ where: { id, status: from as never }, data: { status: 'CANCELLED', cancelledAt: new Date() } })).count === 1
  })
  if (swapped !== true) {
    const now = await prisma.order.findUnique({ where: { id }, select: { status: true } })
    if (!(byChannel && now?.status === 'CANCELLED')) return { ok: false, status: now?.status ?? null, ...(swapped ? { stop: swapped } : {}) }
  }
  const order = await prisma.order.findUnique({ where: { id } })
  // Cascade: void shipments + restore stock + audit + SSE. Safe to run twice.
  const { handleOrderCancelled } = await import('./index.js')
  const cleanup = await handleOrderCancelled(id)
  // A line apart from the cancel a channel sync brings: who cancelled it, and why.
  const { auditLogService } = await import('../audit-log.service.js')
  void auditLogService.write({ userId: more.actor, entityType: 'Order', entityId: id, action: 'manual-cancel', before: { status: from }, after: { status: 'CANCELLED' }, metadata: { reason: more.reason, channel: more.channel, ...cleanup, channelAck: more.channelAck } })
  return { ok: true, order, cleanup }
}

const CHANGED = 'The order changed while it was being cancelled (a channel update or another cancel). Nothing was cancelled: reload it and try again.'

/** POST /api/orders/:id/cancel — the answer the route gives. `actor` = the person who pressed; null = a tool or a job. */
export async function cancelOrder(id: string, reasonText: string | undefined, _log: RouteLog, actor: string | null = null): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const reason = reasonText?.trim() || 'Cancelled by operator'
  return answered(await (async () => {

  const existing = await prisma.order.findUnique({
    where: { id },
    select: { id: true, status: true, channel: true, channelOrderId: true, marketplace: true, fulfillmentMethod: true, shipments: LIVE_PARCELS },
  })
  if (!existing) return reply.status(404).send({ error: 'Order not found' })
  if (existing.status === 'CANCELLED') {
    return reply.status(400).send({
      error: 'Order is already cancelled.',
      code: 'ALREADY_CANCELLED',
    })
  }
  // 07 O1 — PARTIALLY_SHIPPED too: part of the order has already left the shelf.
  if (['SHIPPED', 'DELIVERED', 'PARTIALLY_SHIPPED'].includes(existing.status as string)) {
    return reply.status(400).send({
      error: `Cannot cancel a ${existing.status} order. File a return instead.`,
      code: 'ORDER_TOO_FAR',
    })
  }
  // 07 O10 — a RETURNED or REFUNDED order is past selling: cancelling it would restore stock a second time and tell
  // the channel to cancel a sale it already closed.
  if (['RETURNED', 'REFUNDED'].includes(existing.status as string)) {
    return reply.status(400).send({
      error: `Cannot cancel a ${existing.status} order: it is already past the sale.`,
      code: 'ORDER_TOO_FAR',
    })
  }
  // One parcel that left does not move the order itself: the channel does, later. Until then only the parcel knows.
  const stop = parcelStop(existing.shipments)
  if (stop) return reply.status(409).send({ error: PARCEL_STOP_WORDS[stop], code: stop === 'LEFT' ? 'ORDER_TOO_FAR' : 'LABEL_BUYING' })
  // 07 O10 — an order Amazon ships (FBA, or a live Multi-Channel Fulfilment request; fail closed) is Amazon's to
  // cancel: Nexus would restore stock Amazon holds and call a cancel Amazon does not take for it.
  const amazonShips = await amazonFulfilledRefusal(prisma, existing)
  if (amazonShips) {
    return reply.status(400).send({
      error: 'Amazon ships this order (FBA or Multi-Channel Fulfilment): cancel it in Seller Central or on its MCF request. Nothing was cancelled.',
      code: amazonShips.code,
    })
  }

  // 2026-12-24 — eBay counts a cancel for "out of stock" against the shop, so the reason is asked, never guessed.
  if (existing.channel === 'EBAY' && existing.channelOrderId) {
    if (!mapReasonToEbay(reasonText)) return reply.status(400).send({ error: EBAY_REASON_NEEDED, code: 'REASON_NEEDED' })
  }

  // 07 O1 — the Amazon marketplace id comes from the order's own market. The old six-market map sent every
  // other market (NL, BE, SE, PL, IE, …) with the Italian id. A market with no known id is refused here,
  // before anything changes, rather than told to Amazon under another market.
  if (existing.channel === 'AMAZON' && existing.channelOrderId) {
    const { amazonMarketplaceIdFor } = await import('../reviews/amazon-solicitations.service.js')
    if (!amazonMarketplaceIdFor(existing.marketplace)) {
      return reply.status(400).send({
        error: `Nexus does not know the Amazon marketplace id of market "${existing.marketplace ?? 'none'}". Nothing was cancelled: cancel this order in Seller Central.`,
        code: 'UNKNOWN_AMAZON_MARKETPLACE',
      })
    }
  }

  const channel = String(existing.channel)
  let channelAck: ChannelCancelResult | null = null
  if (existing.channelOrderId && isCancelChannel(channel)) {
    channelAck = await cancelAtChannel({ id, channel, channelOrderId: existing.channelOrderId, marketplace: existing.marketplace }, reason, actor)
    const { state } = channelAck
    // The channel has it and works on it: that is what was asked. Nexus goes on when the answer is there.
    if (state === 'ASKED') return reply.status(202).send({ asked: true, code: `${channel}_ASKED`, words: channelAck.error, channelAck, channel, channelOrderId: existing.channelOrderId })
    if (!channelAck.ok) return reply.status(409).send({ error: channelAck.error ?? `${channelWords(channel)} did not cancel the order. Nothing was cancelled.`, code: `${channel}_${state ?? 'NOT_SURE'}`, channelAck })
  }
  const told = !!channelAck && !channelAck.dryRun

  const done = await cancelHere(id, existing.status, { reason, channel, channelAck, actor })
  if (done.ok === false && done.stop) return reply.status(409).send({ error: told ? `${channelWords(channel)} has cancelled the order, but its parcel has left. Stop the parcel at the carrier, or wait until it comes back.` : PARCEL_STOP_WORDS[done.stop], code: done.stop === 'LEFT' ? 'ORDER_TOO_FAR' : 'LABEL_BUYING', ...(told ? { channelAck } : {}) })
  if (done.ok === false) return reply.status(409).send({ error: told ? `${channelWords(channel)} has cancelled the order, but it changed in Nexus at the same moment. Load it again and look.` : CHANGED, code: 'ORDER_CHANGED', ...(told ? { channelAck } : {}) })

  return {
    order: done.order,
    cleanup: done.cleanup,
    // Only true when somebody still has to cancel it on the channel: its switch is off, or it has no cancel (or no channel).
    channelPushbackPending: !told,
    channelAck,
    channel: existing.channel,
    channelOrderId: existing.channelOrderId,
  }
  })())
}

/**
 * POST /api/orders/:id/cancel/answer — "not sure" ends with what a person saw on the channel. Yes: the order is cancelled
 * there, so Nexus cancels it too. No: it is not, so the try is over, the parcel may go, and the order may be cancelled again.
 * With no try open, "no" is about an order cancelled here that the channel calls shipped: it becomes shipped, and with
 * `takePieces` the pieces that came back at the cancel leave the stock again (cancelled-but-shipped.ts).
 */
export async function answerNotSure(id: string, cancelled: unknown, actor: string | null, takePieces = false): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    if (typeof cancelled !== 'boolean') return reply.status(400).send({ error: 'Say what the channel shows: is the order cancelled there? Yes or no.', code: 'BAD_INPUT' })
    const [order, open] = await Promise.all([prisma.order.findUnique({ where: { id }, select: { status: true, channel: true, channelOrderId: true } }), openTry(id)])
    if (!order) return reply.status(404).send({ error: 'Order not found' })
    if (!open && !cancelled) {
      try {
        const went = await takeAsShipped(id, actor, takePieces)
        if (went) return { ok: true, cancelled: false, shipped: true, ...went }
      } catch (error) {
        if (error instanceof StepRefused) return reply.status(409).send({ error: error.words, code: error.code })
        throw error
      }
    }
    if (!open) return reply.status(409).send({ error: 'No cancel of this order is open any more. Load it again.', code: 'NOT_OPEN' })
    if (open.state !== 'NOT_SURE') return reply.status(409).send({ error: `${channelWords(open.channel)} has the cancel, and Nexus still reads its answer. Wait for it.`, code: 'STILL_ASKED' })
    const name = channelWords(open.channel)
    const words = cancelled ? `A person looked on ${name}: it is cancelled there.` : `A person looked on ${name}: it is not cancelled there.`
    if (!(await noteTry(open.id, { state: cancelled ? 'CANCELLED' : 'REFUSED', ref: null, words }, { by: actor ?? 'person' }))) return reply.status(409).send({ error: 'No cancel of this order is open any more. Load it again.', code: 'NOT_OPEN' })
    if (!cancelled) return { ok: true, cancelled: false }
    if (order.status === 'CANCELLED') { await closeTry(id); return { ok: true, cancelled: true } }
    const ack: ChannelCancelResult = { ok: true, channel: open.channel as ChannelCancelResult['channel'], channelOrderId: order.channelOrderId, ackRef: open.channelRef, dryRun: false, state: 'CANCELLED' }
    if (CLOSED_FOR_CANCEL.includes(order.status)) {
      await closeTry(id)
      return reply.status(409).send({ error: `This order is ${order.status} in Nexus: a parcel has left. It stays as it is. Stop the parcel, or wait for the return.`, code: 'ORDER_TOO_FAR' })
    }
    const done = await cancelHere(id, order.status, { reason: open.reason, channel: open.channel, channelAck: ack, actor })
    if (done.ok === false && done.stop) {
      await closeTry(id)
      return reply.status(409).send({ error: 'A parcel of this order has left. The order stays as it is. Stop the parcel, or wait for the return.', code: 'ORDER_TOO_FAR' })
    }
    return done.ok === true ? { ok: true, cancelled: true, cleanup: done.cleanup } : reply.status(409).send({ error: 'The order changed at the same moment. Load it again and look.', code: 'ORDER_CHANGED' })
  })())
}

/** POST /api/orders/:id/cancel/answer/undo — the pieces that `takePieces` took out are on the shelf after all: they go back, once. */
export async function undoTakenPieces(id: string, actor: string | null): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    try { return { ok: true, ...(await putPiecesBack(id, actor)) } } catch (error) {
      if (error instanceof StepRefused) return reply.status(409).send({ error: error.words, code: error.code })
      throw error
    }
  })())
}
