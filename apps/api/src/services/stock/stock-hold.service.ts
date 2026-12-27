/**
 * MCP full control 08 S6 — holds placed and released by a person (the stock page and Claude's reserve-stock). Moved
 * out of routes/stock.routes.ts (`POST /stock/reserve`, `/stock/release/:id`; stock-change.vitest.test.ts holds the
 * routes' answers):
 *   placeHold      refuses a product that sells from shared stock (a hold on own stock would hold nothing buyers see),
 *                  reserves through reserveStockInTx and re-advertises the product in the SAME transaction (Stock W2-1;
 *                  before, the recascade ran after the commit, fire-and-forget, so a failed one left listings showing
 *                  the held units until the next movement or the 30-minute drift heal).
 *   releaseHold    releases through releaseReservationFromStockPage, whose release re-advertises the freed units once,
 *                  after its commit (K3: stock-level.service `recascadeHeldProducts`, the one place for hold changes
 *                  made outside these in-transaction recascades).
 *
 * Stock W2-1 — non-sellable holds (plan docs/fulfillment-redesign/stock/plan.md §4): QUARANTINE, DAMAGED and QC_HOLD
 * are hold reasons on the existing StockReservation (`reason` is a free string: no migration). The units stay on hand
 * (`quantity`), leave `available` (a HARD hold), and the listings drop them in the hold's own transaction. Own
 * WAREHOUSE locations only (Amazon FBA and Shopify locations are another system's number). They never expire.
 *   releaseHoldUnits  releases N of a person's hold: the hold is released and the rest held again, in one transaction.
 *   writeOffHold      writes off N held units: a WRITE_OFF movement through applyStockMovementInTx (COGS booked, cost
 *                     layers consumed), the rest held again, in one transaction.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { lockProductStock } from '../stock-lock.js'
import { afterRecascadeCommit, afterStockMovementCommit, ProtectedLocationError, recascadeProductInTx, type StockMovementTxResult } from '../stock-movement.service.js'
import { endWasAsked, releaseReservationFromStockPage, releaseReservationInTx, reserveStockInTx, writeOffHeldUnitsInTx, type ReserveStockArgs } from '../stock-level.service.js'

/** Units on the shelf that may not be sold. */
export const NON_SELLABLE_HOLD_REASONS = ['QUARANTINE', 'DAMAGED', 'QC_HOLD'] as const
export type NonSellableHoldReason = (typeof NON_SELLABLE_HOLD_REASONS)[number]
export const isNonSellable = (reason: string | null | undefined): reason is NonSellableHoldReason =>
  (NON_SELLABLE_HOLD_REASONS as readonly string[]).includes(String(reason))

/** The reasons a person may choose for a hold (POST /api/stock/holds). Order and FBA-send holds are made by their flows. */
export const PERSON_HOLD_REASONS = ['MANUAL_HOLD', 'PROMOTION', ...NON_SELLABLE_HOLD_REASONS] as const
export type PersonHoldReason = (typeof PERSON_HOLD_REASONS)[number]
export const isPersonHoldReason = (reason: string | null | undefined): reason is PersonHoldReason =>
  (PERSON_HOLD_REASONS as readonly string[]).includes(String(reason))

/**
 * A hold with no end: non-sellable units, and a person's hold (by hand, for a promotion, for an order) without an end they
 * typed. The column is not null, so a far-future date (as OPEN_ORDER). Before 2026-12-24 these took reserveStockInTx's 24 h:
 * the units of an order went back on sale after a day, and a promotion's units read "Expired".
 */
const NO_END_TTL_MS = 365 * 24 * 60 * 60 * 1000
const OPEN_ORDER_STATUSES = ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED', 'ON_HOLD', 'AWAITING_PAYMENT'] as const

/** The open order a person names for a hold: by the number every page shows (a shop order's "#1500" too), or by its id. */
async function openOrderId(named: string): Promise<string> {
  const text = named.trim()
  const bare = text.replace(/^#/, '')
  const found = await prisma.order.findMany({
    where: { deletedAt: null, OR: [{ id: text }, { channelOrderId: { equals: bare, mode: 'insensitive' } }, { channel: 'SHOPIFY', shopifyMetadata: { path: ['name'], equals: `#${bare}` } }] },
    select: { id: true, status: true },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })
  if (found.length === 0) throw new HoldRefusal('ORDER_NOT_FOUND', 404, `No order has the number "${text}". Write it as it stands on the order.`)
  const open = found.find((order) => (OPEN_ORDER_STATUSES as readonly string[]).includes(order.status))
  if (!open) throw new HoldRefusal('ORDER_CLOSED', 409, `Order ${text} is shipped, cancelled or paid back: it needs no units kept.`)
  return open.id
}

/** A product that sells from shared stock: a hold on this business's own stock would hold nothing buyers see. */
export class PooledHoldRefusal extends Error {
  readonly code = 'pooled_product' as const
  constructor() {
    super('This product sells from shared stock. Its listings follow that stock, so a hold on your own stock would not hold anything buyers see. Holds for orders are made in the shared stock automatically.')
    this.name = 'PooledHoldRefusal'
  }
}

/** A hold change refused before anything was written; `status` is the HTTP answer. */
export class HoldRefusal extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'ALREADY_SETTLED' | 'pool_hold' | 'NOT_NON_SELLABLE' | 'NOT_PARTLY_RELEASABLE' | 'BAD_QUANTITY' | 'NOT_OWN_WAREHOUSE' | 'ORDER_NOT_FOUND' | 'ORDER_CLOSED', readonly status: number, message: string) {
    super(message)
    this.name = 'HoldRefusal'
  }
}

/** A non-sellable hold is placed at an own warehouse only: FBA and Shopify locations hold another system's number. */
async function refuseUnlessOwnWarehouse(tx: Prisma.TransactionClient, locationId: string) {
  const location = await tx.stockLocation.findUnique({ where: { id: locationId }, select: { type: true } })
  if (location?.type === 'AMAZON_FBA' || location?.type === 'SHOPIFY_LOCATION') {
    throw new ProtectedLocationError(locationId, location.type, 'a hold')
  }
  if (location?.type !== 'WAREHOUSE') throw new HoldRefusal('NOT_OWN_WAREHOUSE', 409, 'Units can be quarantined or held as damaged only at your own warehouse.')
}

const units = (value: unknown): number | null => (Number.isInteger(value) && (value as number) > 0 ? (value as number) : null)

export async function placeHold(input: ReserveStockArgs & { actor: string }) {
  const nonSellable = isNonSellable(input.reason)
  // A non-sellable hold records what is physically on the shelf; it protects no sale, so a product that sells from
  // shared stock may have one (lent units held this way leave the pool through its trigger).
  if (!nonSellable) {
    const { pooledNow } = await import('../stock-pool/pool-guard.js')
    if ((await pooledNow(prisma, [input.productId])).has(input.productId)) throw new PooledHoldRefusal()
  }
  // Settled by the order itself when it ships or is cancelled (every hold with its id is), so it must be the order's own id.
  const orderId = input.orderId ? await openOrderId(input.orderId) : undefined
  const noEnd = nonSellable || (input.ttlMs === undefined && (!!orderId || input.reason === 'MANUAL_HOLD' || input.reason === 'PROMOTION'))
  const done = await prisma.$transaction(async (tx) => {
    if (nonSellable) await refuseUnlessOwnWarehouse(tx, input.locationId)
    const reservation = await reserveStockInTx(tx, { ...input, orderId, ...(nonSellable ? { kind: 'HARD' as const } : {}), ...(noEnd ? { ttlMs: NO_END_TTL_MS } : {}) })
    const recascade = await recascadeProductInTx(tx, input.productId, { reason: 'MANUAL_ADJUSTMENT', referenceType: 'RESERVATION', referenceId: reservation.id, actor: input.actor })
    return { reservation, recascade }
  })
  if (done.recascade.ok) await afterRecascadeCommit(input.productId, done.recascade, 'MANUAL_ADJUSTMENT')
  return done.reservation
}

export async function releaseHold(reservationId: string, opts: { actor: string }) {
  return await releaseReservationFromStockPage(reservationId, { actor: opts.actor })
}

/** Lock the hold's product, then read the hold (a concurrent release or write-off may have settled it meanwhile). */
async function lockedOpenHold(tx: Prisma.TransactionClient, reservationId: string) {
  const target = await tx.stockReservation.findUnique({ where: { id: reservationId }, select: { stockLevel: { select: { productId: true } } } })
  if (!target) throw new HoldRefusal('NOT_FOUND', 404, 'This hold does not exist.')
  await lockProductStock(tx, [target.stockLevel.productId])
  const hold = await tx.stockReservation.findUnique({
    where: { id: reservationId },
    include: { stockLevel: { select: { productId: true, variationId: true, locationId: true, location: { select: { type: true } } } } },
  })
  if (!hold) throw new HoldRefusal('NOT_FOUND', 404, 'This hold does not exist.')
  if (hold.releasedAt || hold.consumedAt) throw new HoldRefusal('ALREADY_SETTLED', 409, 'This hold was already released or written off.')
  if (hold.consumerWorkspaceId) throw new HoldRefusal('pool_hold', 409, "This hold keeps your stock for another business's order; it is settled by that order.")
  return hold
}

type OpenHold = Awaited<ReturnType<typeof lockedOpenHold>>

/**
 * Hold the rest of a split hold again: same reason, kind, order and end; without an end when nobody gave it one, and when its end is
 * over: a person who releases a part keeps the rest, and a new end a second later would put it on sale (`sweepExpiredReservations`).
 */
async function holdRest(tx: Prisma.TransactionClient, hold: OpenHold, rest: number, actor: string, note: string) {
  const left = hold.expiresAt.getTime() - Date.now()
  return reserveStockInTx(tx, {
    productId: hold.stockLevel.productId,
    variationId: hold.stockLevel.variationId ?? undefined,
    locationId: hold.stockLevel.locationId,
    quantity: rest,
    orderId: hold.orderId ?? undefined,
    reason: hold.reason as ReserveStockArgs['reason'],
    kind: hold.kind === 'SOFT' ? 'SOFT' : 'HARD',
    ttlMs: left > 0 && endWasAsked(hold) ? left : NO_END_TTL_MS,
    actor,
    note,
  })
}

/**
 * Release `quantity` units of a person's hold (all of it when `quantity` equals the hold). The hold is released and the
 * rest held again as a new hold, with the listings re-advertised, in ONE transaction. Order holds are settled by their
 * order and FBA-send holds by their shipment, so only a person's holds are released in part.
 */
export async function releaseHoldUnits(reservationId: string, opts: { quantity?: number; actor: string; note?: string }) {
  const asked = opts.quantity === undefined ? undefined : units(opts.quantity)
  if (asked === null) throw new HoldRefusal('BAD_QUANTITY', 400, 'quantity must be a whole number above 0')
  const done = await prisma.$transaction(async (tx) => {
    const hold = await lockedOpenHold(tx, reservationId)
    const quantity = asked ?? hold.quantity
    if (quantity > hold.quantity) throw new HoldRefusal('BAD_QUANTITY', 400, `The hold has ${hold.quantity} units; ${quantity} cannot be released.`)
    if (quantity < hold.quantity && (hold.orderId || !isPersonHoldReason(hold.reason))) {
      throw new HoldRefusal('NOT_PARTLY_RELEASABLE', 409, 'Only a hold a person made can be released in part; order and FBA-send holds are settled by their flow.')
    }
    const released = await releaseReservationInTx(tx, reservationId, { actor: opts.actor, reason: opts.note ? `Released ${quantity} · ${opts.note}` : `Released ${quantity}` })
    const rest = hold.quantity - quantity
    const remaining = rest > 0 ? await holdRest(tx, hold, rest, opts.actor, `rest of hold ${reservationId} after releasing ${quantity}`) : null
    const recascade = await recascadeProductInTx(tx, hold.stockLevel.productId, { reason: 'MANUAL_ADJUSTMENT', referenceType: 'RESERVATION', referenceId: reservationId, actor: opts.actor })
    return { released, remaining, recascade, productId: hold.stockLevel.productId, quantity }
  })
  if (done.recascade.ok) await afterRecascadeCommit(done.productId, done.recascade, 'MANUAL_ADJUSTMENT')
  return { released: done.released, remaining: done.remaining, releasedUnits: done.quantity }
}

/**
 * Write off `quantity` units of a non-sellable hold (all of it when omitted): the units leave on hand as ONE WRITE_OFF
 * (COGS booked, cost layers consumed, FEFO lots), the hold is marked consumed with what was written off, and the rest is
 * held again, with the listings re-advertised, in ONE transaction. Only QUARANTINE / DAMAGED / QC_HOLD holds: units
 * held for an order or a promotion are written off through an adjustment, not through their hold.
 */
export async function writeOffHold(reservationId: string, opts: { quantity?: number; actor: string; note?: string }) {
  const asked = opts.quantity === undefined ? undefined : units(opts.quantity)
  if (asked === null) throw new HoldRefusal('BAD_QUANTITY', 400, 'quantity must be a whole number above 0')
  const done = await prisma.$transaction(async (tx) => {
    const hold = await lockedOpenHold(tx, reservationId)
    if (!isNonSellable(hold.reason) || hold.kind === 'SOFT') {
      throw new HoldRefusal('NOT_NON_SELLABLE', 409, 'Only quarantined, damaged or QC-held units are written off from their hold.')
    }
    const type = hold.stockLevel.location.type
    if (type === 'AMAZON_FBA' || type === 'SHOPIFY_LOCATION') throw new ProtectedLocationError(hold.stockLevel.locationId, type, 'a write-off')
    if (type !== 'WAREHOUSE') throw new HoldRefusal('NOT_OWN_WAREHOUSE', 409, 'Held units are written off only at your own warehouse.')
    const take = asked ?? hold.quantity
    if (take > hold.quantity) throw new HoldRefusal('BAD_QUANTITY', 400, `The hold has ${hold.quantity} units; ${take} cannot be written off.`)
    const out = await writeOffHeldUnitsInTx(tx, reservationId, { units: take, actor: opts.actor, note: opts.note })
    const rest = hold.quantity - take
    const remaining = rest > 0 ? await holdRest(tx, hold, rest, opts.actor, `rest of hold ${reservationId} after writing off ${take}`) : null
    // The write-off's own cascade ran with the whole hold out of `reserved`; the rest is held again after it, so the
    // listings are worked out once more here, under the same lock, before anything commits.
    const recascade = await recascadeProductInTx(tx, hold.stockLevel.productId, { reason: 'WRITE_OFF', referenceType: 'RESERVATION', referenceId: reservationId, actor: opts.actor })
    return { consumed: out.consumed, committed: out.committed as StockMovementTxResult[], remaining, recascade, productId: hold.stockLevel.productId, take }
  })
  for (const committed of done.committed) await afterStockMovementCommit({ productId: done.productId, reason: 'WRITE_OFF' }, committed)
  if (done.recascade.ok) await afterRecascadeCommit(done.productId, done.recascade, 'WRITE_OFF')
  return { writtenOff: done.consumed, remaining: done.remaining, writtenOffUnits: done.take, movementIds: done.committed.map((c) => c.movement.id as string) }
}
