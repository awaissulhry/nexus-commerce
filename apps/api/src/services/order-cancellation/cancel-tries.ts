/**
 * Every try to cancel an order at its channel, kept as a row (`ChannelCancel`): why, what was asked, what the channel said.
 *
 *   - At most ONE try is open per order: the order's row is locked, and `openOrderId` is unique in the database.
 *   - While it is open, `Order.cancelOpen` (ASKED | NOT_SURE) stops the parcel at every door of the wait
 *     (fulfillment/order-wait.ts): no label, no "shipped", no batch, no automatic message. Written here only, and always in
 *     the transaction that writes the row.
 *   - A refused try stays and is over: the next press may ask again, with another reason, as a new row.
 *   - ASKING is a press that is calling the channel right now. A process that dies in the middle leaves it behind: after
 *     `ASKING_DEAD_MS` nobody knows what happened, and it becomes NOT_SURE (cancel-look.service.ts). It is never asked twice.
 */
import type { Prisma } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'

export type CancelState = 'CANCELLED' | 'REFUSED' | 'ASKED' | 'NOT_SURE'
export type CancelChannel = 'AMAZON' | 'EBAY' | 'SHOPIFY'
/** What is known for sure, and what a person reads. `ref` = the channel's number. */
export interface CancelAnswer { state: CancelState; ref: string | null; words: string | null }

/** A press never needs this long: its calls end after a minute each. */
export const ASKING_DEAD_MS = 5 * 60_000
const MINUTE = 60_000
/** Minutes until the next look, one after the other; the last one repeats until the try is two weeks old. */
const LOOKS: Record<'ASKED' | 'NOT_SURE', readonly number[]> = { ASKED: [1, 1, 1, 2, 2, 3, 5, 5, 10, 10, 15, 30, 60], NOT_SURE: [5, 10, 15, 30, 60, 180] }
/** Longer than any channel may take (cancel-look.service.ts); after that only a person can say. */
const LOOK_FOR_MS = 14 * 24 * 60 * MINUTE
export function nextLook(state: 'ASKED' | 'NOT_SURE', looks: number, askedAt: Date, now: Date): Date | null {
  if (now.getTime() - askedAt.getTime() > LOOK_FOR_MS) return null
  const plan = LOOKS[state]
  return new Date(now.getTime() + plan[Math.min(looks, plan.length - 1)] * MINUTE)
}

export const TRY_SELECT = { id: true, orderId: true, channel: true, state: true, reason: true, channelReason: true, channelRef: true, channelWords: true, askedBy: true, askedAt: true, lookedAt: true, looks: true, settledAt: true, settledBy: true } as const
export type CancelTry = Prisma.ChannelCancelGetPayload<{ select: typeof TRY_SELECT }>

/** An order nobody cancels any more. */
export const CLOSED_FOR_CANCEL: readonly string[] = ['CANCELLED', 'PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'REFUNDED']
const LEFT: readonly string[] = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']

/**
 * What stops a cancel although the order still says "to ship": one parcel that left keeps the order on PROCESSING until the
 * channel reports it (ship-shipment.service.ts), so the parcels themselves are asked. null = nothing.
 */
export type ParcelStop = 'LEFT' | 'LABEL_BUYING'
export function parcelStop(shipments: ReadonlyArray<{ status: string; labelAttemptId: string | null }>): ParcelStop | null {
  if (shipments.some((s) => LEFT.includes(s.status))) return 'LEFT'
  return shipments.some((s) => s.labelAttemptId) ? 'LABEL_BUYING' : null
}
export const PARCEL_STOP_WORDS: Record<ParcelStop, string> = {
  LEFT: 'A parcel of this order has left, so it cannot be cancelled any more. Stop the parcel at the carrier, or make a return when it comes back. Nothing was cancelled.',
  LABEL_BUYING: 'A label is being bought for this order right now, or the carrier has not answered yet. Try again in some minutes. Nothing was cancelled.',
}
export const LIVE_PARCELS = { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { status: true, labelAttemptId: true } } satisfies Prisma.Order$shipmentsArgs

export type Claim = { kind: 'MINE'; id: string } | { kind: 'OPEN'; open: CancelTry } | { kind: 'NO'; words: string }

export const openTry = (orderId: string): Promise<CancelTry | null> => prisma.channelCancel.findUnique({ where: { workspace_openOrderId: workspaceKey({ openOrderId: orderId }) }, select: TRY_SELECT })

/**
 * This press may ask the channel now (MINE), or a try is open already, or it may not be asked at all. The label claim takes
 * the same row lock (label-attempt.ts): either the label is being bought and this answers no, or the label is refused.
 */
export async function claimTry(input: { orderId: string; channel: CancelChannel; reason: string; channelReason: string | null; actor: string | null }): Promise<Claim> {
  return prisma.$transaction(async (tx): Promise<Claim> => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR NO KEY UPDATE`
    const open = await tx.channelCancel.findUnique({ where: { workspace_openOrderId: workspaceKey({ openOrderId: input.orderId }) }, select: TRY_SELECT })
    if (open) return { kind: 'OPEN', open }
    const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { status: true, changeOpen: true, shipments: LIVE_PARCELS } })
    if (!order || CLOSED_FOR_CANCEL.includes(order.status)) return { kind: 'NO', words: 'The order changed in the meantime. Load it again and look' }
    if (order.changeOpen) return { kind: 'NO', words: 'Shopify is being asked for another size in this order. Look at that first' }
    const stop = parcelStop(order.shipments)
    if (stop === 'LEFT') return { kind: 'NO', words: 'A parcel of this order has left' }
    if (stop) return { kind: 'NO', words: 'A label is being bought for this order right now. Wait a moment, then try again' }
    const { id } = await tx.channelCancel.create({ data: { orderId: input.orderId, openOrderId: input.orderId, channel: input.channel, reason: input.reason.slice(0, 300), channelReason: input.channelReason, askedBy: input.actor }, select: { id: true } })
    await tx.order.update({ where: { id: input.orderId }, data: { cancelOpen: 'ASKED' } })
    return { kind: 'MINE', id }
  })
}

/**
 * Writes down what the channel (or a person: `by`) said. False = the try was over already, and nothing is written.
 * REFUSED ends the try: the parcel may go. CANCELLED does not yet: the parcel stands still until Nexus has cancelled the order
 * too (`closeTry`), and a process that dies in between is finished by the look job.
 */
export async function noteTry(id: string, answer: CancelAnswer, more: { by?: string | null; looked?: boolean; now?: Date } = {}): Promise<boolean> {
  const now = more.now ?? new Date()
  return prisma.$transaction(async (tx) => {
    const seen = await tx.channelCancel.findUnique({ where: { id }, select: { orderId: true } })
    if (!seen) return false
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${seen.orderId} FOR NO KEY UPDATE`
    // Read under the lock: two looks at the same moment count one after the other.
    const row = await tx.channelCancel.findUniqueOrThrow({ where: { id }, select: { looks: true, askedAt: true, state: true } })
    const { state } = answer
    // A new state starts its own row of looks.
    const looks = more.looked ? row.looks + 1 : row.state === state ? row.looks : 0
    const again = state === 'REFUSED' ? null : state === 'CANCELLED' ? new Date(now.getTime() + MINUTE) : nextLook(state, looks, row.askedAt, now)
    const { count } = await tx.channelCancel.updateMany({
      // What the channel has done is never undone by a slower look.
      where: { id, openOrderId: { not: null }, ...(state === 'CANCELLED' ? {} : { state: { not: 'CANCELLED' } }) },
      data: {
        state, ...(answer.ref ? { channelRef: answer.ref } : {}), channelWords: answer.words?.slice(0, 500) ?? null, looks, lookAgainAt: again, ...(more.looked ? { lookedAt: now } : {}),
        ...(state === 'REFUSED' || state === 'CANCELLED' ? { settledAt: now, settledBy: more.by ?? null } : {}), ...(state === 'REFUSED' ? { openOrderId: null } : {}),
      },
    })
    if (count === 1) await tx.order.update({ where: { id: seen.orderId }, data: { cancelOpen: state === 'REFUSED' ? null : state === 'NOT_SURE' ? 'NOT_SURE' : 'ASKED' } })
    return count === 1
  })
}

/** The order is cancelled in Nexus, by whatever way it came: an open try is answered by that, and nothing stands still for it any more. */
export async function closeTry(orderId: string, now = new Date()): Promise<void> {
  if (!(await openTry(orderId))) return
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR NO KEY UPDATE`
    await tx.channelCancel.updateMany({ where: { openOrderId: orderId, state: { not: 'CANCELLED' } }, data: { state: 'CANCELLED', channelWords: null, settledAt: now } })
    await tx.channelCancel.updateMany({ where: { openOrderId: orderId }, data: { openOrderId: null, lookAgainAt: null } })
    await tx.order.update({ where: { id: orderId }, data: { cancelOpen: null } })
  })
}

/** Every try of an order, the newest first, for its history and its window. */
export const triesOf = (orderId: string): Promise<CancelTry[]> => prisma.channelCancel.findMany({ where: { orderId }, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }], take: 20, select: TRY_SELECT })
