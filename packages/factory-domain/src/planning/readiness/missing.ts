import type { BusinessDate } from '../../core/time'
import { decimalOf, QUANTITY_SCALE, type Uom } from '../../product/units/units'
import type { Decimal } from 'decimal.js'
import type { DemandPart, MaterialPegging } from '../mrp/net'
import type { PurchaseFacts } from './readiness'
import { byPriority, isRanked } from '../allocation-priority/rank'

/**
 * WHAT IS MISSING FOR AN ORDER, counted once for every page that says it (Stock, Production, Print and start): "needs 9 m², there is 5.5,
 * comes Monday". Read from the plan's own sharing-out (../mrp/net): what an order needs by its list of materials, what of it was given
 * already, what lies here for it, and what comes. Nothing is guessed: an order whose garments have no released list of materials has no
 * numbers (the caller says so).
 *
 *   needed    all of it, by the list of materials, waste included
 *   given     of it, taken out of stock for it already
 *   there     of the rest, what lies here for it: reserved for it, or free stock the plan counts for it (by day, first come first served)
 *   missing   needed − given − there: nothing here covers it
 *   onTheWay  of the missing, what is ordered from a supplier and counted for it · toOrder  the rest: nobody ordered it yet
 *   comesOn   the day everything missing is here, when all of it is ordered; null: something of it is not ordered (or no day is known)
 *   free      what of the material nobody needs and nobody reserved, at this place now: not the order's, but it can be taken
 *   onHold    what lies here and waits for a test or a check: it counts for nothing until then (`coverOf`: but nobody buys it a second time)
 *
 * Quantities in the material's base unit, four figures. No money, no name of a customer. Pure.
 */

export interface MissingArrival {
  readonly purchaseOrderLineId: string
  readonly purchaseOrderNumber: string | null
  readonly day: BusinessDate | null
  readonly quantity: string
  /** Not sent to the supplier yet. */
  readonly draft: boolean
  /** Its day is over and it is not here. */
  readonly overdue: boolean
}
export interface MissingMaterial {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly uom: Uom
  readonly needed: string
  readonly given: string
  readonly there: string
  readonly missing: string
  readonly onTheWay: string
  readonly toOrder: string
  readonly free: string
  readonly onHold: string
  /** The first day it is needed. */
  readonly neededOn: BusinessDate | null
  readonly comesOn: BusinessDate | null
  readonly arrivals: readonly MissingArrival[]
}

export interface PlannedMaterial {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly uom: Uom
  readonly pegging: MaterialPegging
}

const ZERO = decimalOf('0')
const q = (value: Decimal): string => value.toFixed(QUANTITY_SCALE)
const atLeastZero = (value: Decimal): Decimal => (value.lt(0) ? ZERO : value)

/**
 * What of the material nobody needs and nobody reserved: the usable stock less what the plan counts for its orders. What a reservation of
 * other work holds is not in `usable` already (../mrp/net counts free stock and what the plan's own reservations covered).
 */
export function freeOf(pegging: MaterialPegging): string {
  let taken = ZERO
  for (const coverage of pegging.coverage) for (const supply of coverage.supplies) if (supply.kind === 'STOCK' || supply.kind === 'RESERVATION') taken = taken.plus(decimalOf(supply.quantity))
  return q(atLeastZero(decimalOf(pegging.usable).minus(taken)))
}

interface LaterShare {
  readonly purchaseOrderLineId: string
  readonly purchaseOrderNumber: string | null
  readonly day: BusinessDate
  readonly quantity: string
}
const SHARES = new WeakMap<MaterialPegging, ReadonlyMap<string, readonly LaterShare[]>>()
/**
 * What comes after the day it is needed, shared out once over everybody who misses it: who needs it first gets it first. So two orders never
 * hear of the same ten pieces. By the part's key.
 */
function laterSharesOf(pegging: MaterialPegging, purchaseOf: (purchaseOrderLineId: string) => PurchaseFacts | undefined): ReadonlyMap<string, readonly LaterShare[]> {
  const known = SHARES.get(pegging)
  if (known) return known
  const waits = (purchaseOrderLineId: string): boolean => ['DRAFT', 'PENDING_APPROVAL'].includes(purchaseOf(purchaseOrderLineId)?.purchaseOrderStatus ?? '')
  const lines = pegging.purchases
    .filter((purchase) => purchase.why === 'TOO_LATE' && decimalOf(purchase.notCounted).gt(0) && !waits(purchase.line.purchaseOrderLineId))
    .map(({ line, notCounted }) => ({ line, left: decimalOf(notCounted) }))
    .sort((a, b) => (a.line.dueDate < b.line.dueDate ? -1 : a.line.dueDate > b.line.dueDate ? 1 : 0))
  const shares = new Map<string, LaterShare[]>()
  for (const { part, supplies } of [...pegging.coverage].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
    // What is here for it, or comes in time from an order that is sent, covers it already.
    const covered = supplies.filter((supply) => supply.kind === 'STOCK' || supply.kind === 'RESERVATION' || (supply.kind === 'PURCHASE_ORDER' && supply.purchaseOrderLineId && !waits(supply.purchaseOrderLineId))).reduce((sum, supply) => sum.plus(decimalOf(supply.quantity)), ZERO)
    let rest = decimalOf(part.quantity).minus(decimalOf(part.issued)).minus(covered)
    for (const entry of lines) {
      if (!rest.gt(0)) break
      const quantity = entry.left.lt(rest) ? entry.left : rest
      if (!quantity.gt(0)) continue
      entry.left = entry.left.minus(quantity)
      rest = rest.minus(quantity)
      shares.set(part.key, [...(shares.get(part.key) ?? []), { purchaseOrderLineId: entry.line.purchaseOrderLineId, purchaseOrderNumber: entry.line.purchaseOrderNumber, day: entry.line.dueDate, quantity: q(quantity) }])
    }
  }
  SHARES.set(pegging, shares)
  return shares
}

/** One material for the parts asked for (an order's, a work order's); null: they do not need it. */
export function missingOf(material: PlannedMaterial, wanted: (part: DemandPart) => boolean, purchaseOf: (purchaseOrderLineId: string) => PurchaseFacts | undefined, today: BusinessDate): MissingMaterial | null {
  const { pegging } = material
  const parts = pegging.coverage.filter((coverage) => wanted(coverage.part))
  if (parts.length === 0) return null
  let needed = ZERO
  let given = ZERO
  let there = ZERO
  let toOrder = ZERO
  const arrivals = new Map<string, { quantity: Decimal; day: BusinessDate | null }>()
  const days: BusinessDate[] = []
  for (const { part, day, supplies } of parts) {
    needed = needed.plus(decimalOf(part.quantity))
    given = given.plus(decimalOf(part.issued))
    days.push(day)
    for (const supply of supplies) {
      const quantity = decimalOf(supply.quantity)
      if (supply.kind === 'STOCK' || supply.kind === 'RESERVATION') there = there.plus(quantity)
      else if (supply.kind === 'PURCHASE_ORDER' && supply.purchaseOrderLineId) {
        const known = arrivals.get(supply.purchaseOrderLineId)
        arrivals.set(supply.purchaseOrderLineId, { quantity: (known?.quantity ?? ZERO).plus(quantity), day: known?.day ?? supply.date ?? purchaseOf(supply.purchaseOrderLineId)?.dueDate ?? null })
      } else if (supply.kind === 'PLANNED' || supply.kind === 'FIRM') toOrder = toOrder.plus(quantity)
    }
  }
  // More was given than the list asks (a second cut): nothing is missing for it.
  const missing = atLeastZero(needed.minus(given).minus(there))
  let onTheWay = ZERO
  const comes = [...arrivals].map(([purchaseOrderLineId, entry]): MissingArrival => {
    const facts = purchaseOf(purchaseOrderLineId)
    const draft = facts?.purchaseOrderStatus === 'DRAFT' || facts?.purchaseOrderStatus === 'PENDING_APPROVAL'
    if (draft) toOrder = toOrder.plus(entry.quantity)
    else onTheWay = onTheWay.plus(entry.quantity)
    return { purchaseOrderLineId, purchaseOrderNumber: facts?.purchaseOrderNumber ?? null, day: entry.day, quantity: q(entry.quantity), draft, overdue: !draft && entry.day !== null && entry.day < today }
  })
  // What comes after the need is not counted for the order, but the person asks "when is it here": its share of the later lines.
  const later = laterSharesOf(pegging, purchaseOf)
  for (const { part } of parts) {
    for (const share of later.get(part.key) ?? []) {
      const quantity = decimalOf(share.quantity)
      const known = comes.findIndex((arrival) => arrival.purchaseOrderLineId === share.purchaseOrderLineId && !arrival.draft)
      if (known >= 0) comes[known] = { ...comes[known]!, quantity: q(decimalOf(comes[known]!.quantity).plus(quantity)) }
      else comes.push({ purchaseOrderLineId: share.purchaseOrderLineId, purchaseOrderNumber: share.purchaseOrderNumber, day: share.day, quantity: q(quantity), draft: false, overdue: share.day < today })
      onTheWay = onTheWay.plus(quantity)
      toOrder = atLeastZero(toOrder.minus(quantity))
    }
  }
  comes.sort((a, b) => (a.day ?? '9999-12-31').localeCompare(b.day ?? '9999-12-31') || (a.purchaseOrderNumber ?? '').localeCompare(b.purchaseOrderNumber ?? ''))
  const ordered = comes.filter((arrival) => !arrival.draft)
  const allOrdered = missing.gt(0) && missing.minus(onTheWay).lte(0) && ordered.length > 0 && ordered.every((arrival) => arrival.day !== null)
  return {
    itemId: material.itemId,
    itemColourId: material.itemColourId,
    uom: material.uom,
    needed: q(needed),
    given: q(given),
    there: q(there),
    missing: q(missing),
    onTheWay: q(onTheWay.gt(missing) ? missing : onTheWay),
    toOrder: q(atLeastZero(missing.minus(onTheWay))),
    free: freeOf(pegging),
    onHold: pegging.held,
    neededOn: [...days].sort()[0] ?? null,
    comesOn: allOrdered ? ordered.at(-1)!.day : null,
    arrivals: missing.gt(0) ? comes : [],
  }
}

/** A material over every order that needs it: the numbers of one row of the stock. */
export interface StockNeed {
  /** What open orders still need of it: their lists of materials less what they got. */
  readonly forOrders: string
  readonly missing: string
  readonly free: string
  /** Its first order that is short, with the day it needs it. */
  readonly firstShort: { readonly orderId: string; readonly orderNumber: string; readonly partyId: string | null; readonly workOrderId: string | null; readonly day: BusinessDate } | null
}
export function stockNeedOf(pegging: MaterialPegging): StockNeed {
  let needed = ZERO
  let there = ZERO
  let firstShort: StockNeed['firstShort'] = null
  for (const { part, day, supplies } of pegging.coverage) {
    const open = atLeastZero(decimalOf(part.quantity).minus(decimalOf(part.issued)))
    const here = supplies.filter((supply) => supply.kind === 'STOCK' || supply.kind === 'RESERVATION').reduce((sum, supply) => sum.plus(decimalOf(supply.quantity)), ZERO)
    needed = needed.plus(open)
    there = there.plus(here.gt(open) ? open : here)
    if (open.minus(here).gt(0) && (firstShort === null || day < firstShort.day)) firstShort = { orderId: part.orderId, orderNumber: part.orderNumber, partyId: part.partyId, workOrderId: part.workOrderId, day }
  }
  return { forOrders: q(needed), missing: q(atLeastZero(needed.minus(there))), free: freeOf(pegging), firstShort }
}

/** An open purchase line of the material, with what of it the open orders can use. */
export interface CoverPurchase {
  readonly orderId: string
  readonly orderNumber: string
  readonly status: string
  readonly quantity: string
  readonly day: BusinessDate
}
/**
 * What stands behind a missing thing, told once for every page that says it is to buy (Stock, Today, the list "To buy", the order window):
 *
 *   onHold    here, and it waits for its test or its check. Goods that are BAD (failed, rejected, not good, put aside) cover nothing.
 *   comes     on an order that went to the supplier, also when it comes after the day it is needed: late is asked for, never bought again
 *   written   on an order that did not go yet (a draft, or it waits for a yes), with the orders
 *   toBuy     the rest: nobody did anything about it
 */
export interface MissingCover {
  readonly onHold: string
  readonly comes: string
  /** The day all of `comes` is here. */
  readonly comesOn: BusinessDate | null
  /** How much of `comes` is past its day. */
  readonly late: string
  readonly written: string
  readonly orders: readonly { readonly id: string; readonly number: string; readonly waitsYes: boolean }[]
  readonly toBuy: string
}
const NOT_SENT: readonly string[] = ['DRAFT', 'PENDING_APPROVAL']

/** Null: nothing is missing. */
export function coverOf(input: { readonly missing: string; readonly waits: string; readonly purchases: readonly CoverPurchase[]; readonly today: BusinessDate }): MissingCover | null {
  let left = decimalOf(input.missing)
  if (!left.gt(0)) return null
  const take = (of: string): Decimal => {
    const amount = decimalOf(of).gt(left) ? left : atLeastZero(decimalOf(of))
    left = left.minus(amount)
    return amount
  }
  const onHold = take(input.waits)
  let comes = ZERO
  let late = ZERO
  let comesOn: BusinessDate | null = null
  let written = ZERO
  const orders = new Map<string, MissingCover['orders'][number]>()
  const byDay = [...input.purchases].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.orderNumber.localeCompare(b.orderNumber)))
  for (const line of byDay.filter((entry) => !NOT_SENT.includes(entry.status))) {
    const amount = take(line.quantity)
    if (!amount.gt(0)) continue
    comes = comes.plus(amount)
    comesOn = line.day
    if (line.day < input.today) late = late.plus(amount)
  }
  for (const line of byDay.filter((entry) => NOT_SENT.includes(entry.status))) {
    const amount = take(line.quantity)
    if (!amount.gt(0)) continue
    written = written.plus(amount)
    orders.set(line.orderId, { id: line.orderId, number: line.orderNumber, waitsYes: line.status === 'PENDING_APPROVAL' })
  }
  return { onHold: q(onHold), comes: q(comes), comesOn, late: q(late), written: q(written), orders: [...orders.values()], toBuy: q(left) }
}

/** One demand of an order and what of the material it misses that no supplier brings. */
export interface ShortPart {
  readonly orderId: string
  /** A sample's demand: it is no order's own piece. */
  readonly sample: boolean
  readonly day: BusinessDate
  readonly quantity: string
  /** The order's rank, only where the plan shares this material out by rank: such an order is served first, whatever its day. */
  readonly rank?: number
}
/** Who misses this material, and how much nobody is bringing: not here, and on no order that went to a supplier. */
export function shortPartsOf(pegging: MaterialPegging, purchaseOf: (purchaseOrderLineId: string) => PurchaseFacts | undefined): ShortPart[] {
  const later = laterSharesOf(pegging, purchaseOf)
  return pegging.coverage.flatMap(({ part, day, supplies }): ShortPart[] => {
    let open = decimalOf(part.quantity).minus(decimalOf(part.issued))
    for (const supply of supplies) {
      const sent = supply.kind === 'PURCHASE_ORDER' && supply.purchaseOrderLineId !== undefined && !NOT_SENT.includes(purchaseOf(supply.purchaseOrderLineId)?.purchaseOrderStatus ?? '')
      if (supply.kind === 'STOCK' || supply.kind === 'RESERVATION' || sent) open = open.minus(decimalOf(supply.quantity))
    }
    for (const share of later.get(part.key) ?? []) open = open.minus(decimalOf(share.quantity))
    const rank = pegging.allocation === 'PRIORITY' && isRanked(part) ? { rank: part.rank! } : {}
    return open.gt(0) ? [{ orderId: part.orderId, sample: part.sample !== undefined, day, quantity: q(open), ...rank }] : []
  })
}

/** Whose turn it is: of what one demand misses, what an order that did not go yet brings, and what is still to buy. The rest waits here for its check. */
export interface CoverShare extends ShortPart {
  /** Here already, waiting for its check. */
  readonly waits: string
  readonly written: string
  readonly toBuy: string
}
/**
 * The answer of `coverOf` shared out over everybody who misses the material, as it will be given: who needs it first gets what is here already (its
 * check passed), then what is written on an order; what is still to buy is for those who need it last. So a page never sends a person to buy for an
 * order whose goods lie here.
 */
export function coverShares(parts: readonly ShortPart[], cover: Pick<MissingCover, 'written' | 'toBuy'>): CoverShare[] {
  const all = parts.reduce((sum, part) => sum.plus(decimalOf(part.quantity)), ZERO)
  let written = decimalOf(cover.written)
  let here = atLeastZero(all.minus(written).minus(decimalOf(cover.toBuy)))
  const take = (from: Decimal, want: Decimal): Decimal => (from.gt(want) ? want : from)
  // The plan's own turn (../allocation-priority/rank): ranked orders first, then by day.
  return parts
    .map((part, index) => ({ part, day: part.day, index }))
    .sort(byPriority)
    .map(({ part }) => {
      let open = decimalOf(part.quantity)
      const waits = take(here, open)
      here = here.minus(waits)
      open = open.minus(waits)
      const draft = take(written, open)
      written = written.minus(draft)
      return { ...part, waits: q(waits), written: q(draft), toBuy: q(open.minus(draft)) }
    })
}

/** What a material's open purchase lines bring its open orders: what the plan counted, and what comes after the day it is needed. */
export function usefulPurchasesOf(pegging: MaterialPegging, orderOf: (purchaseOrderLineId: string) => { readonly id: string; readonly status: string } | undefined): CoverPurchase[] {
  return pegging.purchases.flatMap(({ line, counted, notCounted, why }) => {
    const order = orderOf(line.purchaseOrderLineId)
    const quantity = decimalOf(counted).plus(why === 'TOO_LATE' ? decimalOf(notCounted) : ZERO)
    return order && quantity.gt(0) ? [{ orderId: order.id, orderNumber: line.purchaseOrderNumber, status: order.status, quantity: q(quantity), day: line.dueDate }] : []
  })
}
