/**
 * Messages, the parcel waits — ONE order's wait: why it waits, until when, and the refusal every door gives meanwhile.
 *
 * The wait lives in the five snooze columns of the order. `shipSnoozeKind` says what they mean:
 *   null, PERSON                    "hide until": the order leaves the Ship queue, nothing is stopped (as always).
 *   SIZE_CHECK, ADDRESS_CHECK       we asked the buyer; the parcel waits for the answer.
 *   HOLD                            a person said "wait", with a reason.
 *
 * It ENDS BY ITSELF: every reader compares the time, no job has to run. And it never makes an order late: whatever the
 * column says, a wait is over 2 hours before the ship-by time, also when the channel moves that time forward afterwards.
 * No ship-by time → no wait. Never an order Amazon ships.
 *
 * The doors that ask `waitRefusal` (409 ORDER_WAITS): shipment.service.ts (create, print, reprint), label-attempt.ts (the
 * claim, under the order's lock), amazon-buy-shipping.service.ts, ship-shipment.service.ts (not a carrier's scan: that is a
 * fact), amazon-mcf.service.ts, and the pick batch. A new way to make a parcel, buy a label or ship must ask it too.
 *
 * A CANCEL that is open at the channel stops the parcel at the same doors (409 CANCEL_OPEN): `Order.cancelOpen`, written only
 * by order-cancellation/cancel-tries.ts. It has no end time: it is over when the channel has answered, or when a person says
 * what they saw on the channel ("not sure"). Nothing here clears it: no release, no wake, no end of a wait.
 *
 * Another size that Shopify is being asked for stops the parcel in the same way (409 CHANGE_OPEN): `Order.changeOpen`, written
 * only by orders/change-size/. While nobody knows which size the order says, no label may name one.
 *
 * A BLOCKED BUYER stops every NEW label of the order (409 BUYER_BLOCKED): `shipSnoozeKind` = BLOCKED, written only by
 * customers/buyer-decision.ts after a PERSON blocked the buyer. No end time either: a block that ends by itself 2 hours before
 * ship-by would be a word on a page. It ends when a person says "Ship anyway" for this order, or that the buyer is safe. A
 * label that is printed already goes (`printed`): the block came too late for it.
 */
import type { Prisma } from '@prisma/client'
import { amazonFulfilledRefusal } from './amazon-fulfilled-order.js'
import { canTransition } from './shipment-state.js'

export const WAIT_KINDS = ['SIZE_CHECK', 'ADDRESS_CHECK', 'HOLD'] as const
export type WaitKind = (typeof WAIT_KINDS)[number]
export const ASKED_KINDS: readonly WaitKind[] = ['SIZE_CHECK', 'ADDRESS_CHECK']
/** The wait is over this long before the ship-by time, whatever a rule or a person says. */
export const SHIP_BY_MARGIN_HOURS = 2
const MARGIN_MS = SHIP_BY_MARGIN_HOURS * 3_600_000

/**
 * Why no hold can be set for want of time; null = it can. A parcel that stands here is held without an end (`holdOrders`), so it
 * asks for no time, also when the order is late. Without a parcel only a wait is left, and that ends before the ship-by time.
 */
export function noTimeToHold(order: { shipByDate: Date | null; shipments: ReadonlyArray<{ status: string }> }, now: Date): string | null {
  const live = order.shipments.filter((s) => s.status !== 'CANCELLED')
  if (live.some((s) => s.status !== 'ON_HOLD' && canTransition(s.status, 'ON_HOLD'))) return null
  if (!order.shipByDate) return 'This order has no ship-by time, so Nexus does not know when the wait must end.'
  // "Within 2 hours" stood on an order that was three days late.
  if (order.shipByDate < now) return live.length ? 'It is late, and its parcel can no longer be held.' : 'It is late and has no parcel yet, so there is nothing to hold.'
  return order.shipByDate.getTime() - now.getTime() <= MARGIN_MS ? 'It must ship within 2 hours: there is no time left to wait.' : null
}

const WAIT_WORDS: Record<WaitKind, string> = {
  SIZE_CHECK: 'We asked the buyer if the size is right',
  ADDRESS_CHECK: 'We asked the buyer for the address',
  HOLD: 'Somebody holds it',
}

/** The columns `waitOf` reads. Select them wherever a door loads its order. */
export const WAIT_SELECT = { shipByDate: true, shipSnoozedUntil: true, shipSnoozeKind: true, shipSnoozeReason: true, cancelOpen: true, changeOpen: true } as const
export interface WaitRow {
  shipByDate?: Date | null
  shipSnoozedUntil?: Date | null
  shipSnoozeKind?: string | null
  shipSnoozeReason?: string | null
  cancelOpen?: string | null
  changeOpen?: string | null
}
/** Every column of the wait, empty. Clearing one alone would leave a wait without a reason, or a reason without a wait. */
export const NO_WAIT = { shipSnoozedUntil: null, shipSnoozedBy: null, shipSnoozeKind: null, shipSnoozeReason: null, shipSnoozeRunId: null } as const

const isWaitKind = (kind: string | null | undefined): kind is WaitKind => (WAIT_KINDS as readonly string[]).includes(kind ?? '')

/** When this order's wait or "hide until" ends: a wait at the latest 2 hours before ship-by. null = neither runs now. */
export function hiddenUntil(order: WaitRow, now: Date = new Date()): Date | null {
  if (!order.shipSnoozedUntil) return null
  let until = order.shipSnoozedUntil.getTime()
  if (isWaitKind(order.shipSnoozeKind) && order.shipByDate) until = Math.min(until, order.shipByDate.getTime() - MARGIN_MS)
  return until > now.getTime() ? new Date(until) : null
}

export interface OrderWait { until: Date; kind: WaitKind; reason: string }
/** The wait that stops the parcel now; null = the parcel may go (also while it is only hidden from the queue). */
export function waitOf(order: WaitRow, now: Date = new Date()): OrderWait | null {
  if (!isWaitKind(order.shipSnoozeKind)) return null
  const until = hiddenUntil(order, now)
  return until ? { until, kind: order.shipSnoozeKind, reason: order.shipSnoozeReason?.trim() || WAIT_WORDS[order.shipSnoozeKind] } : null
}

export type CancelOpen = 'ASKED' | 'NOT_SURE'
const CANCEL_WORDS: Record<CancelOpen, string> = {
  ASKED: 'A cancel of this order is asked at the channel, and the answer is not there yet',
  NOT_SURE: 'Nobody knows if the channel took the cancel of this order',
}
/** The cancel that stops the parcel until the channel, or a person, has answered; null = none is open. */
export function cancelOf(order: WaitRow): { state: CancelOpen; reason: string } | null {
  if (!order.cancelOpen) return null
  const state: CancelOpen = order.cancelOpen === 'NOT_SURE' ? 'NOT_SURE' : 'ASKED'
  return { state, reason: CANCEL_WORDS[state] }
}
const CHANGE_WORDS: Record<CancelOpen, string> = {
  ASKED: 'Shopify is being asked for another size in this order',
  NOT_SURE: 'Nobody knows if Shopify changed the size of this order',
}
/** The change of a size that stops the parcel until Shopify, or a person, has answered; null = none is open. */
export function changeOf(order: WaitRow): { state: CancelOpen; reason: string } | null {
  if (!order.changeOpen) return null
  const state: CancelOpen = order.changeOpen === 'NOT_SURE' ? 'NOT_SURE' : 'ASKED'
  return { state, reason: CHANGE_WORDS[state] }
}
/** What is open at the channel and stops the parcel: a cancel, or a change of the size. */
export const openAtChannel = (order: WaitRow): { state: CancelOpen; reason: string } | null => cancelOf(order) ?? changeOf(order)
/** The kind of a stop because of the buyer. Not one of WAIT_KINDS: those end by themselves. */
export const BLOCKED = 'BLOCKED'
/** The block that stops the parcel until a person decides; null = none. The reason names who blocked the buyer, and when. */
export const blockOf = (order: WaitRow): { reason: string } | null =>
  order.shipSnoozeKind === BLOCKED ? { reason: order.shipSnoozeReason?.trim() || 'This buyer is blocked' } : null
/** What a person can do about it, for every door. */
export const BLOCKED_WAY_OUT = 'Cancel the order, or press “Ship anyway” in the order.'

/** Nothing may be done with the parcel now: it waits, a cancel or a change of the size is open, or the buyer is blocked. */
export const stopsParcel = (order: WaitRow, now: Date = new Date()): boolean => !!cancelOf(order) || !!changeOf(order) || !!blockOf(order) || !!waitOf(order, now)
/** What a list shows beside a parcel that stands still. A cancel and a blocked buyer have no end time. */
export function standsStill(order: WaitRow, now: Date = new Date(), parcel: { printed?: boolean } = {}): { kind: WaitKind | 'CANCEL' | 'CHANGE' | 'BLOCKED'; until: Date | null; reason: string } | null {
  const cancel = cancelOf(order)
  if (cancel) return { kind: 'CANCEL', until: null, reason: cancel.reason }
  const change = changeOf(order)
  if (change) return { kind: 'CHANGE', until: null, reason: change.reason }
  const block = parcel.printed ? null : blockOf(order)
  return block ? { kind: 'BLOCKED', until: null, reason: block.reason } : waitOf(order, now)
}

/** "Fri 25 Dec, 10:00", on the clock of the warehouse. */
export const waitTime = (at: Date): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at)

export interface OrderWaitsBody { error: string; code: 'ORDER_WAITS' | 'CANCEL_OPEN' | 'CHANGE_OPEN' | 'BUYER_BLOCKED'; until: string | null; reason: string }
/** What a door answers while the parcel waits, a cancel is open, or the buyer is blocked; null = go on. `printed`: this parcel has its label. */
export function waitRefusal(order: WaitRow, now: Date = new Date(), parcel: { printed?: boolean } = {}): { status: 409; body: OrderWaitsBody } | null {
  const cancel = cancelOf(order)
  if (cancel) return { status: 409, body: { error: `${cancel.reason}. Do not ship it. ${cancel.state === 'ASKED' ? 'Nexus reads the answer by itself.' : 'Look on the channel, then say in the order what you saw.'}`, code: 'CANCEL_OPEN', until: null, reason: cancel.reason } }
  const change = changeOf(order)
  if (change) return { status: 409, body: { error: `${change.reason}. ${change.state === 'ASKED' ? 'Wait a moment, then try again.' : 'Press “Look again” in the order first.'}`, code: 'CHANGE_OPEN', until: null, reason: change.reason } }
  const block = blockOf(order)
  if (block && !parcel.printed) return { status: 409, body: { error: `${block.reason}. ${BLOCKED_WAY_OUT}`, code: 'BUYER_BLOCKED', until: null, reason: block.reason } }
  const wait = waitOf(order, now)
  return wait && { status: 409, body: { error: `This parcel waits until ${waitTime(wait.until)}. ${wait.reason}. Release it first, or let the wait end by itself.`, code: 'ORDER_WAITS', until: wait.until.toISOString(), reason: wait.reason } }
}

/** A cancel or a change is open, or the buyer is blocked: the parcel stands still, whatever the time says. Both are safe for empty columns. */
const STOPPED: Prisma.OrderWhereInput = { OR: [{ cancelOpen: { not: null } }, { changeOpen: { not: null } }, { shipSnoozeKind: BLOCKED }] }
const NOT_STOPPED: Prisma.OrderWhereInput = { cancelOpen: null, changeOpen: null, OR: [{ shipSnoozeKind: null }, { shipSnoozeKind: { not: BLOCKED } }] }

/** `stopsParcel` as a `where`: the parcel of this order is stopped now. */
export const waitsWhere = (now: Date): Prisma.OrderWhereInput => ({
  OR: [STOPPED, { shipSnoozeKind: { in: [...WAIT_KINDS] }, shipSnoozedUntil: { gt: now }, OR: [{ shipByDate: null }, { shipByDate: { gt: new Date(now.getTime() + MARGIN_MS) } }] }],
})
/** The exact opposite, safe for empty columns. */
export const doesNotWaitWhere = (now: Date): Prisma.OrderWhereInput => ({
  AND: [NOT_STOPPED, { OR: [{ shipSnoozedUntil: null }, { shipSnoozedUntil: { lte: now } }, { shipSnoozeKind: null }, { shipSnoozeKind: { notIn: [...WAIT_KINDS] } }, { shipByDate: { lte: new Date(now.getTime() + MARGIN_MS) } }] }],
})
/** Out of the Ship queue now: it waits, somebody hid it (`hiddenUntil`), or a cancel is open. */
export const hiddenWhere = (now: Date): Prisma.OrderWhereInput => ({
  OR: [STOPPED, { shipSnoozedUntil: { gt: now }, OR: [{ shipSnoozeKind: null }, { shipSnoozeKind: { notIn: [...WAIT_KINDS] } }, { shipByDate: null }, { shipByDate: { gt: new Date(now.getTime() + MARGIN_MS) } }] }],
})
export const notHiddenWhere = (now: Date): Prisma.OrderWhereInput => ({
  AND: [NOT_STOPPED, { OR: [{ shipSnoozedUntil: null }, { shipSnoozedUntil: { lte: now } }, { shipSnoozeKind: { in: [...WAIT_KINDS] }, shipByDate: { lte: new Date(now.getTime() + MARGIN_MS) } }] }],
})
/** `hiddenWhere` for one order. */
export const isHidden = (order: WaitRow, now: Date = new Date()): boolean => !!cancelOf(order) || !!changeOf(order) || !!blockOf(order) || !!hiddenUntil(order, now)

// ── Setting and ending it ───────────────────────────────────────────

type Tx = Prisma.TransactionClient
export type WaitProblem = 'NOT_FOUND' | 'NOT_OPEN' | 'AMAZON_SHIPS' | 'HAS_LEFT' | 'LABEL_BUYING' | 'HAS_LABEL' | 'NO_SHIP_BY' | 'TOO_LATE' | 'PUT_ASIDE' | 'CANCEL_OPEN' | 'CHANGE_OPEN' | 'BUYER_BLOCKED'
export type SetWaitAnswer = { ok: true; until: Date } | { ok: false; code: WaitProblem; words: string }

const LEFT = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']

const PARCEL_SELECT = { status: true, labelUrl: true, sendcloudParcelId: true, labelPrintedAt: true, labelAttemptId: true } as const
/** This parcel has its label: printed or bought already. */
export const hasPrintedLabel = (s: { status: unknown; labelUrl?: string | null; sendcloudParcelId?: string | null; labelPrintedAt?: Date | null }): boolean =>
  !!(s.labelUrl || s.sendcloudParcelId || s.labelPrintedAt || s.status === 'LABEL_PRINTED')

/**
 * Makes the parcel wait. Run it in the transaction that writes the question, so there is never one without the other.
 * The order's row is locked first; the label claim locks the same row, so either the label is bought and this answers
 * LABEL_BUYING / HAS_LABEL, or the wait stands and the label is refused. Nothing is written when it answers a problem.
 */
export async function setOrderWait(tx: Tx, input: { orderId: string; kind: WaitKind; reason?: string | null; until?: Date | null; runId?: string | null; actor: string; now?: Date }): Promise<SetWaitAnswer> {
  const now = input.now ?? new Date()
  const no = (code: WaitProblem, words: string): SetWaitAnswer => ({ ok: false, code, words })
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR NO KEY UPDATE`
  const order = await tx.order.findFirst({
    where: { id: input.orderId, deletedAt: null },
    select: {
      id: true, status: true, channel: true, fulfillmentMethod: true, ...WAIT_SELECT, shipSnoozedBy: true, shipSnoozeRunId: true,
      shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: PARCEL_SELECT },
    },
  })
  if (!order) return no('NOT_FOUND', 'This order is not here.')
  if (await amazonFulfilledRefusal(tx, order)) return no('AMAZON_SHIPS', 'Amazon ships this order: nobody can hold it.')
  if (order.shipments.some((s) => LEFT.includes(s.status))) return no('HAS_LEFT', 'The parcel has left.')
  if (!['PENDING', 'PROCESSING'].includes(order.status)) return no('NOT_OPEN', `This order is ${order.status.toLowerCase().replace(/_/g, ' ')}: its parcel cannot wait.`)
  const cancel = cancelOf(order)
  if (cancel) return no('CANCEL_OPEN', `${cancel.reason}.`)
  const change = changeOf(order)
  if (change) return no('CHANGE_OPEN', `${change.reason}.`)
  const block = blockOf(order)
  if (block) return no('BUYER_BLOCKED', `${block.reason}.`)
  if (order.shipments.some((s) => s.labelAttemptId)) return no('LABEL_BUYING', 'A label is being bought for this order right now.')
  const asks = ASKED_KINDS.includes(input.kind)
  // A person may still stop a parcel with a label before it leaves; a question by itself comes too late for it.
  if (asks && order.shipments.some(hasPrintedLabel)) return no('HAS_LABEL', 'The label is printed already.')
  if (!order.shipByDate) return no('NO_SHIP_BY', 'This order has no ship-by time, so Nexus does not know when the wait must end.')
  const latest = order.shipByDate.getTime() - MARGIN_MS
  if (latest <= now.getTime()) return no('TOO_LATE', `It must ship by ${waitTime(order.shipByDate)}: there is no time left to wait.`)
  const running = hiddenUntil(order, now)
  // Two questions about one order: the parcel waits for the later end.
  const other = asks && running && (ASKED_KINDS as readonly string[]).includes(order.shipSnoozeKind ?? '') ? running.getTime() : 0
  const until = new Date(Math.min(latest, Math.max(other, input.until?.getTime() ?? latest)))
  if (until.getTime() <= now.getTime()) return no('TOO_LATE', 'The end of the wait must be in the future.')
  // One place in the order for one wait. A question never moves what a person decided; a person's hold never shortens
  // a longer "hide until" behind their back.
  if (running && (asks ? !(ASKED_KINDS as readonly string[]).includes(order.shipSnoozeKind ?? '') : !waitOf(order, now) && running > until)) return no('PUT_ASIDE', `Somebody put this order aside until ${waitTime(running)}. Wake it first.`)
  const reason = input.reason?.trim().slice(0, 300) || null
  await tx.order.update({ where: { id: order.id }, data: { shipSnoozedUntil: until, shipSnoozedBy: input.actor, shipSnoozeKind: input.kind, shipSnoozeReason: reason, shipSnoozeRunId: input.runId ?? null } })
  await tx.auditLog.create({
    data: {
      userId: input.actor, entityType: 'Order', entityId: order.id, action: 'order.wait',
      before: { until: running?.toISOString() ?? null, kind: running ? order.shipSnoozeKind : null, reason: running ? order.shipSnoozeReason : null },
      after: { until: until.toISOString(), kind: input.kind, reason, runId: input.runId ?? null },
    },
  })
  return { ok: true, until }
}

/** Ends the wait before its time. Only a wait of `kinds` (and of `runId`): a person's "hide until" is never touched. Answers whether one ran. */
export async function endOrderWait(tx: Tx, input: { orderId: string; kinds?: readonly WaitKind[]; runId?: string; actor: string; why?: string; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date()
  const row = await tx.order.findUnique({ where: { id: input.orderId }, select: WAIT_SELECT })
  const { count } = await tx.order.updateMany({
    where: { id: input.orderId, shipSnoozeKind: { in: [...(input.kinds ?? WAIT_KINDS)] }, ...(input.runId ? { shipSnoozeRunId: input.runId } : {}) },
    data: { ...NO_WAIT },
  })
  const ran = count === 1 && row ? waitOf(row, now) : null
  if (ran) await tx.auditLog.create({ data: { userId: input.actor, entityType: 'Order', entityId: input.orderId, action: 'order.wait.end', before: { until: ran.until.toISOString(), kind: ran.kind, reason: ran.reason }, after: { why: input.why ?? null } } })
  return !!ran
}

/**
 * Stops the NEW labels of an order because a person blocked its buyer. The order's row is locked, as the label claim does:
 * either the label is bought first, and then this parcel goes, or the block stands and the label is refused. False = there is
 * nothing to stop: the parcel left, Amazon ships it, or every parcel has its label already.
 */
export async function blockOrder(tx: Tx, input: { orderId: string; reason: string; actor: string; now?: Date }): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR NO KEY UPDATE`
  const order = await tx.order.findFirst({
    where: { id: input.orderId, deletedAt: null, status: { in: ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED'] } },
    select: { id: true, status: true, channel: true, fulfillmentMethod: true, ...WAIT_SELECT, shipSnoozedBy: true, shipSnoozeRunId: true, shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: PARCEL_SELECT } },
  })
  if (!order || blockOf(order) || await amazonFulfilledRefusal(tx, order)) return false
  // A label that is being bought at this moment counts as printed: the money is spent.
  if (order.shipments.length && order.shipments.every((s) => LEFT.includes(s.status) || hasPrintedLabel(s) || s.labelAttemptId)) return false
  const { shipSnoozedUntil, shipSnoozeKind, shipSnoozeReason, shipSnoozedBy, shipSnoozeRunId } = order
  await tx.order.update({ where: { id: order.id }, data: { ...NO_WAIT, shipSnoozeKind: BLOCKED, shipSnoozeReason: input.reason, shipSnoozedBy: input.actor } })
  await tx.auditLog.create({
    data: {
      userId: input.actor, entityType: 'Order', entityId: order.id, action: 'order.block', after: { reason: input.reason },
      // The wait it stood in: it goes on when the buyer turns out to be safe.
      before: hiddenUntil(order, input.now) ? { shipSnoozedUntil: shipSnoozedUntil!.toISOString(), shipSnoozeKind, shipSnoozeReason, shipSnoozedBy, shipSnoozeRunId } : {},
    },
  })
  return true
}
/** Ends the block of one order. `goOn`: the wait it had before runs on, when its time has not passed. False = it was not blocked. */
export async function unblockOrder(tx: Tx, input: { orderId: string; actor: string; why: string; goOn?: boolean; now?: Date }): Promise<boolean> {
  const now = input.now ?? new Date()
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR NO KEY UPDATE`
  const order = await tx.order.findUnique({ where: { id: input.orderId }, select: WAIT_SELECT })
  const block = order && blockOf(order)
  if (!block) return false
  const last = input.goOn ? await tx.auditLog.findFirst({ where: { entityType: 'Order', entityId: input.orderId, action: 'order.block' }, orderBy: { createdAt: 'desc' }, select: { before: true } }) : null
  const wait = (last?.before ?? {}) as { shipSnoozedUntil?: string; shipSnoozeKind?: string | null; shipSnoozeReason?: string | null; shipSnoozedBy?: string | null; shipSnoozeRunId?: string | null }
  const until = wait.shipSnoozedUntil ? new Date(wait.shipSnoozedUntil) : null
  await tx.order.update({ where: { id: input.orderId }, data: until && until > now ? { shipSnoozedUntil: until, shipSnoozeKind: wait.shipSnoozeKind ?? null, shipSnoozeReason: wait.shipSnoozeReason ?? null, shipSnoozedBy: wait.shipSnoozedBy ?? null, shipSnoozeRunId: wait.shipSnoozeRunId ?? null } : { ...NO_WAIT } })
  await tx.auditLog.create({ data: { userId: input.actor, entityType: 'Order', entityId: input.orderId, action: 'order.block.end', before: { reason: block.reason }, after: { why: input.why } } })
  return true
}
