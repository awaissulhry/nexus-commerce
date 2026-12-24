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
 */
import type { Prisma } from '@prisma/client'
import { amazonFulfilledRefusal } from './amazon-fulfilled-order.js'

export const WAIT_KINDS = ['SIZE_CHECK', 'ADDRESS_CHECK', 'HOLD'] as const
export type WaitKind = (typeof WAIT_KINDS)[number]
export const ASKED_KINDS: readonly WaitKind[] = ['SIZE_CHECK', 'ADDRESS_CHECK']
/** The wait is over this long before the ship-by time, whatever a rule or a person says. */
export const SHIP_BY_MARGIN_HOURS = 2
const MARGIN_MS = SHIP_BY_MARGIN_HOURS * 3_600_000

const WAIT_WORDS: Record<WaitKind, string> = {
  SIZE_CHECK: 'We asked the buyer if the size is right',
  ADDRESS_CHECK: 'We asked the buyer for the address',
  HOLD: 'Somebody holds it',
}

/** The columns `waitOf` reads. Select them wherever a door loads its order. */
export const WAIT_SELECT = { shipByDate: true, shipSnoozedUntil: true, shipSnoozeKind: true, shipSnoozeReason: true } as const
export interface WaitRow {
  shipByDate?: Date | null
  shipSnoozedUntil?: Date | null
  shipSnoozeKind?: string | null
  shipSnoozeReason?: string | null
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

/** "Fri 25 Dec, 10:00", on the clock of the warehouse. */
export const waitTime = (at: Date): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at)

export interface OrderWaitsBody { error: string; code: 'ORDER_WAITS'; until: string; reason: string }
/** What a door answers while the parcel waits; null = go on. */
export function waitRefusal(order: WaitRow, now: Date = new Date()): { status: 409; body: OrderWaitsBody } | null {
  const wait = waitOf(order, now)
  return wait && { status: 409, body: { error: `This parcel waits until ${waitTime(wait.until)}. ${wait.reason}. Release it first, or let the wait end by itself.`, code: 'ORDER_WAITS', until: wait.until.toISOString(), reason: wait.reason } }
}

/** `waitOf` as a `where`: the parcel of this order is stopped now. */
export const waitsWhere = (now: Date): Prisma.OrderWhereInput => ({
  shipSnoozeKind: { in: [...WAIT_KINDS] }, shipSnoozedUntil: { gt: now }, OR: [{ shipByDate: null }, { shipByDate: { gt: new Date(now.getTime() + MARGIN_MS) } }],
})
/** The exact opposite, safe for empty columns. */
export const doesNotWaitWhere = (now: Date): Prisma.OrderWhereInput => ({
  OR: [{ shipSnoozedUntil: null }, { shipSnoozedUntil: { lte: now } }, { shipSnoozeKind: null }, { shipSnoozeKind: { notIn: [...WAIT_KINDS] } }, { shipByDate: { lte: new Date(now.getTime() + MARGIN_MS) } }],
})
/** `hiddenUntil` as a `where`: out of the Ship queue now, because it waits or because somebody hid it. */
export const hiddenWhere = (now: Date): Prisma.OrderWhereInput => ({
  shipSnoozedUntil: { gt: now }, OR: [{ shipSnoozeKind: null }, { shipSnoozeKind: { notIn: [...WAIT_KINDS] } }, { shipByDate: null }, { shipByDate: { gt: new Date(now.getTime() + MARGIN_MS) } }],
})
export const notHiddenWhere = (now: Date): Prisma.OrderWhereInput => ({
  OR: [{ shipSnoozedUntil: null }, { shipSnoozedUntil: { lte: now } }, { shipSnoozeKind: { in: [...WAIT_KINDS] }, shipByDate: { lte: new Date(now.getTime() + MARGIN_MS) } }],
})

// ── Setting and ending it ───────────────────────────────────────────

type Tx = Prisma.TransactionClient
export type WaitProblem = 'NOT_FOUND' | 'NOT_OPEN' | 'AMAZON_SHIPS' | 'HAS_LEFT' | 'LABEL_BUYING' | 'HAS_LABEL' | 'NO_SHIP_BY' | 'TOO_LATE' | 'PUT_ASIDE'
export type SetWaitAnswer = { ok: true; until: Date } | { ok: false; code: WaitProblem; words: string }

const LEFT = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']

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
      shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { status: true, labelUrl: true, sendcloudParcelId: true, labelPrintedAt: true, labelAttemptId: true } },
    },
  })
  if (!order) return no('NOT_FOUND', 'This order is not here.')
  if (await amazonFulfilledRefusal(tx, order)) return no('AMAZON_SHIPS', 'Amazon ships this order: nobody can hold it.')
  if (order.shipments.some((s) => LEFT.includes(s.status))) return no('HAS_LEFT', 'The parcel has left.')
  if (!['PENDING', 'PROCESSING'].includes(order.status)) return no('NOT_OPEN', `This order is ${order.status.toLowerCase().replace(/_/g, ' ')}: its parcel cannot wait.`)
  if (order.shipments.some((s) => s.labelAttemptId)) return no('LABEL_BUYING', 'A label is being bought for this order right now.')
  const asks = ASKED_KINDS.includes(input.kind)
  // A person may still stop a parcel with a label before it leaves; a question by itself comes too late for it.
  if (asks && order.shipments.some((s) => s.labelUrl || s.sendcloudParcelId || s.labelPrintedAt || s.status === 'LABEL_PRINTED')) return no('HAS_LABEL', 'The label is printed already.')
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
