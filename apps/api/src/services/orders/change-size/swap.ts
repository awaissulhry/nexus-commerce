/**
 * The change itself, inside ONE transaction: what the order keeps of the old size goes back, the new size is kept, and the line
 * and its parcels say what is SENT (pick list, label and customs paper read them). What the buyer ORDERED stays beside it
 * (`orderedSku`), unless the order itself changed at the shop.
 *
 *   - Locks first, always in this order: no new parcel, the order, its parcels (fulfillment/order-lock.ts), then the stock of
 *     both sizes in one step. Two people, two orders and one last piece: the second one waits, reads again, and is refused.
 *   - Before a label exists only, and never for an order Amazon ships. No Amazon (FBA) number is read or written here.
 *   - Units eBay took at import come back too, and the new size is held as any other: it leaves when the parcel leaves.
 *   - A size that sells from shared stock of another business is refused: its pieces are not ours to move.
 */
import type { Prisma } from '@prisma/client'
import { publishEvent } from '../../../lib/events/publish.js'
import { amazonFulfilledRefusal } from '../../fulfillment/amazon-fulfilled-order.js'
import { cancelOf, changeOf, endOrderWait, hasPrintedLabel, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { lockOrderAndParcels } from '../../fulfillment/order-lock.js'
import { holdsUnrecordedLabel } from '../../fulfillment/shipment.service.js'
import { colourOfVariant } from '../../messages/size-stock.js'
import { sizeKey, sizeOfVariant } from '../../reviews/review-fit.js'
import { addAfter, giveBackTakesInTx, nothingAfter, owedToOrder, releaseReservationInTx, reserveOpenOrderInTx, StockLevelMissingError, type OrderHoldsAfterCommit } from '../../stock-level.service.js'
import { InsufficientStockError } from '../../stock-movement.service.js'
import { StockLocationUnresolved } from '../../default-stock-location.js'
import { fallbackSaleLocationInTx } from '../../stock/sale-location.service.js'
import { pooledNow } from '../../stock-pool/pool-guard.js'
import { poolOrderHold, poolOrderTaken } from '../../stock-pool/pool-doors.js'
import type { ChangeWay } from './changes.js'

export type Tx = Prisma.TransactionClient
export type ChangeCode =
  | 'SWITCH_OFF' | 'NOT_FOUND' | 'CHANGED' | 'AMAZON_SHIPS' | 'CLOSED' | 'NOT_PAID' | 'HAS_LEFT' | 'HAS_LABEL' | 'LABEL_BUYING' | 'CANCEL_OPEN' | 'CHANGE_OPEN' | 'PICKED' | 'NO_SIZE' | 'NOT_A_SIZE' | 'SAME_SIZE' | 'SHARED_STOCK' | 'NOT_FREE'
  | 'NOT_SHOPIFY' | 'NOT_IN_SHOP' | 'NO_RIGHT_AT_SHOP' | 'PRICE' | 'SHOP_REFUSED' | 'NOTHING_TO_UNDO'
/** Nothing was changed, and why. Thrown inside the transaction, so that nothing stays half done. */
export class ChangeRefused extends Error {
  constructor(readonly code: ChangeCode, readonly words: string) { super(words) }
}
const no = (code: ChangeCode, words: string): never => { throw new ChangeRefused(code, words) }

const PRODUCT = { id: true, sku: true, parentId: true, deletedAt: true, categoryAttributes: true, variantAttributes: true } as const
export const CHANGE_ORDER = {
  id: true, status: true, channel: true, marketplace: true, channelConnectionId: true, channelOrderId: true, fulfillmentMethod: true, deletedAt: true, ...WAIT_SELECT,
  items: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }], select: { id: true, sku: true, quantity: true, productId: true, orderedSku: true, orderedProductId: true, externalLineItemId: true, ebayMetadata: true, product: { select: PRODUCT } } },
  shipments: { where: { deletedAt: null, status: { not: 'CANCELLED' as const } }, orderBy: { createdAt: 'asc' as const }, select: { id: true, status: true, labelUrl: true, labelPrintedAt: true, sendcloudParcelId: true, labelAttemptId: true, heldReason: true, warehouseId: true } },
} satisfies Prisma.OrderSelect
export type ChangeOrder = Prisma.OrderGetPayload<{ select: typeof CHANGE_ORDER }>
export type ChangeLine = ChangeOrder['items'][number]
export interface Target { id: string; sku: string; size: string }

const LEFT_ORDER = ['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'REFUNDED']
const LEFT_PARCEL = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED']
/** Why no size of this order can change now; null = one can. The same words stand beside the grey button. */
export function orderProblem(order: Pick<ChangeOrder, 'status' | 'shipments' | 'cancelOpen' | 'changeOpen'>, amazonShips: boolean): { code: ChangeCode; words: string } | null {
  const is = (code: ChangeCode, words: string) => ({ code, words })
  if (amazonShips) return is('AMAZON_SHIPS', 'Amazon ships this order: nobody can change it.')
  if (order.status === 'CANCELLED') return is('CLOSED', 'This order is cancelled.')
  if (LEFT_ORDER.includes(order.status) || order.shipments.some((s) => LEFT_PARCEL.includes(s.status))) return is('HAS_LEFT', 'The parcel has left. Offer a return.')
  if (order.status === 'AWAITING_PAYMENT') return is('NOT_PAID', 'This order is not paid yet.')
  const cancel = cancelOf(order)
  if (cancel) return is('CANCEL_OPEN', `${cancel.reason}.`)
  const change = changeOf(order)
  if (change) return is('CHANGE_OPEN', `${change.reason}.`)
  if (order.shipments.some((s) => s.labelAttemptId)) return is('LABEL_BUYING', 'A label is being bought for this order right now. Wait a moment, then try again.')
  if (order.shipments.some((s) => hasPrintedLabel(s) || holdsUnrecordedLabel(s.heldReason))) return is('HAS_LABEL', 'The label is there already, and it names the old size. Cancel the label first, then change the size.')
  return null
}
/** The parcel is in somebody's hands: the old size must come out of it first. */
export const isPicked = (order: Pick<ChangeOrder, 'shipments'>): boolean => order.shipments.some((s) => s.status === 'PICKED' || s.status === 'PACKED')

/** The size of a line now, or null when it has none. */
export const sizeOfLine = (line: Pick<ChangeLine, 'product'>): string | null => (line.product ? sizeOfVariant(line.product) : null)

/** Takes the locks, then reads the order as it is now. */
export async function lockAndRead(tx: Tx, orderId: string): Promise<ChangeOrder> {
  await lockOrderAndParcels(tx, orderId)
  const order = await tx.order.findFirst({ where: { id: orderId, deletedAt: null }, select: CHANGE_ORDER })
  return order ?? no('NOT_FOUND', 'This order is not here.')
}

/** The line, and the other size as a product; refused with words when it cannot be. */
export async function readTarget(tx: Tx, order: ChangeOrder, input: { lineId: string; toProductId: string; fromProductId?: string | null; tookOut?: boolean }): Promise<{ line: ChangeLine & { productId: string; product: NonNullable<ChangeLine['product']> }; size: string; to: Target }> {
  const problem = orderProblem(order, !!(await amazonFulfilledRefusal(tx, order)))
  if (problem) no(problem.code, problem.words)
  const line = order.items.find((i) => i.id === input.lineId) ?? no('NOT_FOUND', 'This line is not in the order any more.')
  if (input.fromProductId && line.productId !== input.fromProductId) no('CHANGED', 'Somebody changed this line in the meantime. Look again.')
  const size = sizeOfLine(line)
  if (!line.productId || !line.product || !size) return no('NO_SIZE', `Nexus does not know the size of ${line.sku}.`)
  if (input.toProductId === line.productId) no('SAME_SIZE', `Size ${size} is sent already.`)
  const other = await tx.product.findFirst({ where: { id: input.toProductId, deletedAt: null }, select: PRODUCT })
  const to = other && sizeOfVariant(other)
  // Another size of the SAME jacket in the same colour: anything else is another product, with another price and other papers.
  if (!other || !to || !line.product.parentId || other.parentId !== line.product.parentId || (colourOfVariant(other) ?? '') !== (colourOfVariant(line.product) ?? '')) return no('NOT_A_SIZE', 'This is not another size of the same product and colour.')
  if (sizeKey(to) === sizeKey(size)) no('SAME_SIZE', `Size ${size} is sent already.`)
  if (isPicked(order) && !input.tookOut) no('PICKED', `This parcel is picked with size ${size}. Take it out and put size ${to} in, then say so.`)
  return { line: line as never, size, to: { id: other.id, sku: other.sku, size: to } }
}

/** Both sizes are locked in one step, and both must be our own stock. */
export async function lockSizes(tx: Tx, orderId: string, from: string, to: Target): Promise<void> {
  await tx.$executeRaw`SELECT nexus_lock_order_stock(${[from, to.id]}::text[], ${orderId})`
  const shared = await pooledNow(tx, [from, to.id])
  const linked = await tx.stockPoolLink.findMany({ where: { productId: { in: [from, to.id] } }, select: { productId: true } })
  for (const { productId } of linked) {
    const hold = await poolOrderHold(tx, { orderRef: orderId, productId })
    if ((hold && hold.state !== 'released') || await poolOrderTaken(tx, { orderRef: orderId, productId }) > 0) shared.add(productId)
  }
  if (shared.size) no('SHARED_STOCK', 'This size sells from the stock you share with another business. Nexus cannot swap it. Cancel the order and make a new one.')
}

/** What the order keeps of a product now: held in our own warehouses, or taken already when the order came in (eBay). */
async function keptNow(tx: Tx, orderId: string, productId: string) {
  const holds = await tx.stockReservation.findMany({ where: { orderId, releasedAt: null, consumedAt: null, stockLevel: { productId } }, select: { id: true, quantity: true, stockLevel: { select: { locationId: true, location: { select: { type: true } } } } } })
  if (holds.some((h) => h.stockLevel.location.type !== 'WAREHOUSE')) no('AMAZON_SHIPS', 'Amazon keeps a piece for this order: nobody can change it here.')
  const { taken } = await owedToOrder(tx, orderId, productId)
  return { holds, held: holds.reduce((n, h) => n + h.quantity, 0), taken }
}
const unitsOf = (order: ChangeOrder, productId: string, but?: string) => order.items.filter((i) => i.productId === productId && i.id !== but).reduce((n, i) => n + i.quantity, 0)

/** A piece of this size that a person kept for this buyer for 24 hours (messages/size-card.ts keepSize). It is theirs: the change uses it. */
export async function keptForBuyer(db: Pick<Tx, 'buyerThread' | 'stockMovement' | 'stockReservation'>, orderId: string, productId: string): Promise<Array<{ id: string; quantity: number }>> {
  const threads = await db.buyerThread.findMany({ where: { orderId }, select: { id: true } })
  if (!threads.length) return []
  const made = await db.stockMovement.findMany({ where: { referenceType: 'BuyerThread', referenceId: { in: threads.map((t) => t.id) }, productId, reason: 'RESERVATION_CREATED' }, select: { reservationId: true } })
  return made.length ? db.stockReservation.findMany({ where: { id: { in: made.flatMap((m) => m.reservationId ?? []) }, orderId: null, releasedAt: null, consumedAt: null }, select: { id: true, quantity: true } }) : []
}

interface Fit { order: ChangeOrder; actor: string; why: string }
/** Makes what the order keeps of a product exactly `units`: gives back what is too much, or holds what is missing. */
async function keepExactly(tx: Tx, fit: Fit, productId: string, units: number, near?: string | null): Promise<OrderHoldsAfterCommit> {
  const { order, actor, why } = fit
  const after = nothingAfter()
  const now = await keptNow(tx, order.id, productId)
  if (now.held + now.taken === units) return after
  for (const hold of now.holds) { await releaseReservationInTx(tx, hold.id, { actor, reason: why }); after.heldProducts.add(productId) }
  let taken = now.taken
  if (taken > units) { after.committed.push(...await giveBackTakesInTx(tx, { orderId: order.id, productId, actor, why })); taken = 0 }
  if (units <= taken) return after
  // The same shelf as before when it was held already; else where this market sells from, as for a new order.
  const same = now.holds[0]?.stockLevel.locationId ?? null
  const locationId = same ?? near ?? (await fallbackSaleLocationInTx(tx)) ?? no('NOT_FREE', 'Nexus does not know which warehouse to take the piece from.')
  const held = await reserveOpenOrderInTx(tx, { orderId: order.id, productId, locationId, quantity: units - taken, actor, change: true, sale: { channel: order.channel, marketplace: order.channel === 'AMAZON' ? order.marketplace : null, channelConnectionId: order.channelConnectionId } })
  if (held.via === 'refused') no('SHARED_STOCK', held.refusal.error)
  return addAfter(after, held.after)
}

export const notFreeWords = (size: string, free: number, units: number): string =>
  free === 0 ? `Size ${size} is not here: 0 pieces are free.` : free < units ? `Size ${size}: only ${free} ${free === 1 ? 'piece is' : 'pieces are'} free, this order needs ${units}.` : `Size ${size}: no warehouse has ${units} free pieces together.`
/** The other size is not free: how many are, in words. */
async function notFree(tx: Tx, to: Target, units: number): Promise<never> {
  const levels = await tx.stockLevel.findMany({ where: { productId: to.id, location: { type: 'WAREHOUSE', isActive: true } }, select: { available: true } })
  const free = levels.reduce((n, l) => n + Math.max(0, l.available), 0)
  return no('NOT_FREE', notFreeWords(to.size, free, units))
}

/** Keeps the new size for the order: first the piece somebody put aside for this buyer. Refused with words when too few are free. */
async function keepTarget(tx: Tx, fit: Fit, to: Target, units: number, near?: string | null): Promise<OrderHoldsAfterCommit> {
  const after = nothingAfter()
  if (units > 0) for (const piece of await keptForBuyer(tx, fit.order.id, to.id)) { await releaseReservationInTx(tx, piece.id, { actor: fit.actor, reason: fit.why }); after.heldProducts.add(to.id) }
  try { return addAfter(after, await keepExactly(tx, fit, to.id, units, near)) } catch (error) {
    if (error instanceof InsufficientStockError || error instanceof StockLevelMissingError) return notFree(tx, to, units)
    if (error instanceof StockLocationUnresolved) return no('NOT_FREE', 'Nexus does not know which warehouse to take the piece from.')
    throw error
  }
}

/** Holds the new size beside the old one, before anybody is asked (Shopify). Refused when it is not free. */
export async function holdTarget(tx: Tx, order: ChangeOrder, line: ChangeLine, to: Target, actor: string): Promise<OrderHoldsAfterCommit> {
  const near = (await keptNow(tx, order.id, line.productId!)).holds[0]?.stockLevel.locationId
  return keepTarget(tx, { order, actor, why: `Size ${to.size} is sent instead` }, to, unitsOf(order, to.id) + line.quantity, near)
}
/** The shop refused: only the pieces of the other lines stay. */
export const letGoOfTarget = (tx: Tx, order: ChangeOrder, to: Target, actor: string): Promise<OrderHoldsAfterCommit> => keepExactly(tx, { order, actor, why: `Size ${to.size} is not sent` }, to.id, unitsOf(order, to.id))

export interface SwapWrite { way: ChangeWay; actor: string; changeId: string; reason: string | null; /** The new line at the shop (SHOP). */ lineRef?: string | null; tookOut?: boolean }
/**
 * Writes the change: the line, its parcels, the stock of both sizes. The caller holds the locks and checked everything. When the
 * order was cancelled in the meantime (`closed`) the line is still written, and nothing is kept for it.
 */
export async function writeSwap(tx: Tx, order: ChangeOrder, line: ChangeLine, from: Target, to: Target, input: SwapWrite): Promise<OrderHoldsAfterCommit> {
  const { way, actor } = input
  const closed = order.status === 'CANCELLED'
  const back = way === 'HERE' && to.id === line.orderedProductId
  const why = `Size ${to.size} is sent instead of ${from.size}`
  const after = nothingAfter()
  // What was kept of the old size before; a line that never got its piece leaves nothing behind.
  const had = await keptNow(tx, order.id, from.id)
  const next: ChangeOrder = { ...order, items: order.items.map((i) => (i.id === line.id ? { ...i, productId: to.id } : i)) }
  const units = (productId: string) => (closed ? 0 : unitsOf(next, productId))

  await tx.orderItem.update({
    where: { id: line.id },
    data: {
      productId: to.id, sku: back ? line.orderedSku! : to.sku,
      ...(way === 'SHOP' || back ? { orderedSku: null, orderedProductId: null } : { orderedSku: line.orderedSku ?? line.sku, orderedProductId: line.orderedProductId ?? line.productId }),
      ...(way === 'SHOP' && input.lineRef ? { externalLineItemId: input.lineRef } : {}),
      // eBay's reader takes the stock of a line it calls "blocked" or "short" again: this one is held now (ebay-order-writer.ts).
      ...(line.ebayMetadata && typeof line.ebayMetadata === 'object' && 'stockEffect' in line.ebayMetadata ? { ebayMetadata: { ...line.ebayMetadata, stockEffect: 'held' } as Prisma.InputJsonValue } : {}),
    },
  })
  const fit = { order: next, actor, why }
  addAfter(after, await keepExactly(tx, fit, from.id, Math.min(units(from.id), had.held + had.taken)))
  addAfter(after, await keepTarget(tx, fit, to, units(to.id), had.holds[0]?.stockLevel.locationId))

  const parcels = order.shipments.filter((s) => !LEFT_PARCEL.includes(s.status)).map((s) => s.id)
  if (parcels.length) {
    await tx.shipmentItem.updateMany({ where: { shipmentId: { in: parcels }, OR: [{ orderItemId: line.id }, { orderItemId: null, productId: from.id }] }, data: { productId: to.id, sku: back ? line.orderedSku! : to.sku } })
    // A press on "Print label" that read the old size is refused: the parcel is newer now.
    await tx.shipment.updateMany({ where: { id: { in: parcels } }, data: { version: { increment: 1 } } })
  }
  // The question "is the size right?" has its answer.
  await endOrderWait(tx, { orderId: order.id, kinds: ['SIZE_CHECK'], actor, why: `Size ${to.size} is sent` })
  await tx.auditLog.create({
    data: {
      userId: actor, entityType: 'Order', entityId: order.id, action: 'order.change-size',
      before: { lineId: line.id, productId: from.id, sku: line.sku, size: from.size }, after: { lineId: line.id, productId: to.id, sku: to.sku, size: to.size, quantity: line.quantity, way, reason: input.reason, changeId: input.changeId, ...(input.tookOut ? { tookOut: true } : {}) },
    },
  })
  await publishEvent(tx, 'order.updated', { orderId: order.id, channel: order.channel, status: order.status, marketplace: order.marketplace ?? null })
  return after
}
