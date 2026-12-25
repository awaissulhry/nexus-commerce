/**
 * Cancelled in Nexus, and then the channel says "it shipped". The import keeps such an order CANCELLED (order-status-guards.ts:
 * the channel can be slower than the press), so without this nobody would hear of a parcel that left: the sale would not count,
 * and its goods would stand in stock. It waits in Orders › Needs you until a person looked at the channel and says so.
 *
 * The channel's word is what its last read left on the order. An order the channel cancelled itself after it shipped is not
 * meant: that one is cancelled everywhere.
 *
 * THE STOCK. At the cancel its pieces came back on sale. Only a person at the shelf knows if they are there, so they say it:
 *   tick        the pieces leave again through the order's own door (a hold that is taken out), with the order's name and an Undo;
 *   no tick     nothing moves, and the order is marked as owing nothing. Without the mark the owed-order pass
 *               (reservation-reconcile.ts) would take the pieces by itself, today or out of the next delivery.
 * Stock shared with another business is never touched here. An order of which only a part shipped is a live order again: every
 * reader holds and takes its pieces as for any other.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { StockLocationUnresolved } from '../default-stock-location.js'
import { AMAZON_SHIPS_WHERE } from '../fulfillment/amazon-fulfilled-order.js'
import { lockOrderAndParcels } from '../fulfillment/order-lock.js'
import { addAfter, afterOrderHoldsCommit, nothingAfter, owedToOrder, reserveOpenOrderInTx, settleOwedWithoutMovementInTx, StockLevelMissingError, takeShippedUnitsInTx, type OrderHoldsAfterCommit } from '../stock-level.service.js'
import { lockProductStock } from '../stock-lock.js'
import { afterStockMovementCommit, applyStockMovementInTx, InsufficientStockError, type StockMovementInput, type StockMovementTxResult } from '../stock-movement.service.js'
import { fallbackSaleLocationInTx } from '../stock/sale-location.service.js'
import { poolOrderHold } from '../stock-pool/pool-doors.js'

type Tx = Prisma.TransactionClient
const bag = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
const WORDS = { amazonMetadata: true, ebayMetadata: true, shopifyMetadata: true, etsyMetadata: true } as const
interface ChannelWords { channel: string; amazonMetadata?: unknown; ebayMetadata?: unknown; shopifyMetadata?: unknown; etsyMetadata?: unknown }

/** What the channel said when Nexus read the order last: all of it shipped, a part, or nothing of the kind. Pure. */
export function shippedWord(order: ChannelWords): 'ALL' | 'PART' | null {
  const [amazon, ebay, shopify, etsy] = [bag(order.amazonMetadata), bag(order.ebayMetadata), bag(order.shopifyMetadata), bag(bag(order.etsyMetadata).receipt)]
  switch (order.channel) {
    case 'AMAZON': return ['Shipped', 'Delivered'].includes(String(amazon.OrderStatus)) ? 'ALL' : amazon.OrderStatus === 'PartiallyShipped' ? 'PART' : null
    case 'EBAY':
      if (['CANCELLED', 'INACTIVE'].includes(String(ebay.orderStatus)) || /^CANCEL/i.test(String(ebay.cancelState ?? ''))) return null
      return ebay.fulfillmentStatus === 'FULFILLED' ? 'ALL' : ebay.fulfillmentStatus === 'IN_PROGRESS' ? 'PART' : null
    case 'SHOPIFY':
      if (shopify.cancelled_at || ['voided', 'refunded'].includes(String(shopify.financial_status))) return null
      return shopify.fulfillment_status === 'fulfilled' ? 'ALL' : shopify.fulfillment_status === 'partial' ? 'PART' : null
    case 'ETSY': return etsy.isShipped === true && !['canceled', 'fully refunded'].includes(String(etsy.status)) ? 'ALL' : null
    default: return null
  }
}

/** The states a "shipped" of the channel can leave a cancelled order in: eBay's counts as finished, the others keep "cancelled". */
const SHIPPED_STATES: readonly string[] = ['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED']
/** Every order this can be true for: a few, so `cancelledButShipped` can read what the channel said of each. */
export const MAYBE_SHIPPED: Prisma.OrderWhereInput = {
  deletedAt: null, cancelledAt: { not: null }, NOT: AMAZON_SHIPS_WHERE,
  OR: [
    { status: { in: SHIPPED_STATES as never } },
    { status: 'CANCELLED', OR: [
      ...['Shipped', 'PartiallyShipped', 'Delivered'].map((word) => ({ amazonMetadata: { path: ['OrderStatus'], equals: word } })), ...['FULFILLED', 'IN_PROGRESS'].map((word) => ({ ebayMetadata: { path: ['fulfillmentStatus'], equals: word } })),
      ...['fulfilled', 'partial'].map((word) => ({ shopifyMetadata: { path: ['fulfillment_status'], equals: word } })), { etsyMetadata: { path: ['receipt', 'isShipped'], equals: true } },
    ] },
  ],
}

/** Which of these orders are cancelled in Nexus while the channel says that they shipped. */
export async function cancelledButShipped(orders: ReadonlyArray<{ id: string; cancelledAt: Date | null }>): Promise<Set<string>> {
  const ids = orders.flatMap((o) => (o.cancelledAt ? [o.id] : []))
  if (!ids.length) return new Set()
  const rows = await prisma.order.findMany({ where: { AND: [MAYBE_SHIPPED, { id: { in: ids } }] }, select: { id: true, channel: true, ...WORDS } })
  return new Set(rows.filter((o) => shippedWord(o) !== null).map((o) => o.id))
}

const SUCH_ORDER = { id: true, status: true, channel: true, shippedAt: true, cancelledAt: true, marketplace: true, channelConnectionId: true, items: { select: { productId: true, sku: true } }, ...WORDS } satisfies Prisma.OrderSelect
type SuchOrder = Prisma.OrderGetPayload<{ select: typeof SUCH_ORDER }>
async function suchOrder(db: Pick<Tx, 'order'>, id: string): Promise<SuchOrder | null> {
  const order = await db.order.findFirst({ where: { AND: [MAYBE_SHIPPED, { id }] }, select: SUCH_ORDER })
  return order && shippedWord(order) !== null ? order : null
}
const productsOf = (order: SuchOrder): string[] => [...new Set(order.items.flatMap((item) => item.productId ?? []))].sort()

/** `back`: the pieces that stand in our stock although they left. `kept`: still held for the order, so they never came back on sale. */
interface Piece { productId: string; sku: string; back: number; kept: number; /** Its stock belongs to several businesses: another ledger. */ shared: boolean }
async function piecesOf(tx: Tx, order: SuchOrder): Promise<Piece[]> {
  const out: Piece[] = []
  for (const productId of productsOf(order)) {
    const { owed } = await owedToOrder(tx, order.id, productId)
    const own = await tx.stockReservation.aggregate({ where: { orderId: order.id, releasedAt: null, consumedAt: null, stockLevel: { productId } }, _sum: { quantity: true } })
    const link = await tx.stockPoolLink.findFirst({ where: { productId }, select: { id: true } })
    const pooled = link ? await poolOrderHold(tx, { orderRef: order.id, productId }) : null
    const kept = (own._sum.quantity ?? 0) + (pooled?.state === 'open' ? pooled.quantity : 0)
    out.push({ productId, sku: order.items.find((item) => item.productId === productId)!.sku, kept, back: Number.isFinite(owed) ? Math.max(0, owed - kept) : 0, shared: !!link })
  }
  return out
}

/** What the window asks before the press. `pieces` came back on sale at the cancel; `shared`: more of them, in stock two businesses share. */
export interface WentView { part: boolean; pieces: number; shared: number }
/** null = it is no such order (any more). */
export async function wentView(id: string): Promise<WentView | null> {
  return prisma.$transaction(async (tx) => {
    const order = await suchOrder(tx, id)
    if (!order) return null
    const part = shippedWord(order) === 'PART'
    const pieces = part ? [] : await piecesOf(tx, order)
    const sum = (shared: boolean) => pieces.filter((p) => p.shared === shared).reduce((n, p) => n + p.back, 0)
    return { part, pieces: sum(false), shared: sum(true) }
  })
}

/** Nothing was written, and why. Thrown inside the transaction. */
export class StepRefused extends Error {
  constructor(readonly code: 'NOT_ENOUGH' | 'NO_SHELF' | 'NOTHING_TO_UNDO', readonly words: string) { super(words) }
}
export interface WentAnswer { part: boolean; /** Pieces that left the stock now. */ took: number; /** Pieces the person has to look at: in shared stock, or without a shelf here. */ look: number }

const ACTION = 'shipped-after-cancel'
const UNDONE = 'shipped-after-cancel-undo'
const TX = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const BY_HAND = 'Nothing was changed. Answer without the tick, and count it by hand.'

/** The shelf the pieces came back to: of the units given back, else of the hold that was let go; null = nobody knows. */
async function shelfOf(tx: Tx, orderId: string, productId: string): Promise<string | null> {
  const own = { type: 'WAREHOUSE' as const, isActive: true }
  const back = await tx.stockMovement.findFirst({ where: { orderId, productId, reason: 'ORDER_CANCELLED', change: { gt: 0 }, location: own }, orderBy: { createdAt: 'desc' }, select: { locationId: true } })
  if (back?.locationId) return back.locationId
  const hold = await tx.stockReservation.findFirst({ where: { orderId, releasedAt: { not: null }, stockLevel: { productId, location: own } }, orderBy: { releasedAt: 'desc' }, select: { stockLevel: { select: { locationId: true } } } })
  return hold?.stockLevel.locationId ?? null
}

/** Takes the pieces of one product out again, as an order that ships does: held for the order, then taken out. All or nothing. */
async function takeOut(tx: Tx, order: SuchOrder, { productId, sku, back }: Piece, actor: string): Promise<OrderHoldsAfterCommit> {
  const shelf = await shelfOf(tx, order.id, productId)
  const locationId = shelf ?? await fallbackSaleLocationInTx(tx)
  if (!locationId) throw new StepRefused('NO_SHELF', `Nexus does not know from which warehouse ${sku} left. ${BY_HAND}`)
  const took = await tx.stockReservation.aggregate({ where: { orderId: order.id, consumedAt: { not: null }, stockLevel: { productId } }, _sum: { quantity: true } })
  try {
    // The door holds what is asked minus what holds of this order took before: exactly the pieces that left, and never more.
    const hold = await reserveOpenOrderInTx(tx, {
      orderId: order.id, productId, locationId, quantity: (took._sum.quantity ?? 0) + back, actor,
      ...(shelf ? {} : { sale: { channel: order.channel, marketplace: order.channel === 'AMAZON' ? order.marketplace : null, channelConnectionId: order.channelConnectionId } }),
    })
    if (hold.via !== 'own') throw new StepRefused('NO_SHELF', `${sku} is in stock that you share with another business. ${BY_HAND}`)
    const { taken } = await owedToOrder(tx, order.id, productId)
    return addAfter(hold.after, (await takeShippedUnitsInTx(tx, { orderId: order.id, shipped: new Map([[productId, taken + back]]), actor, side: 'warehouse' })).after)
  } catch (error) {
    if (error instanceof StockLocationUnresolved) throw new StepRefused('NO_SHELF', `Nexus does not know from which warehouse ${sku} left. ${BY_HAND}`)
    if (error instanceof InsufficientStockError || error instanceof StockLevelMissingError) {
      const here = error instanceof InsufficientStockError ? Math.max(0, error.have) : 0
      throw new StepRefused('NOT_ENOUGH', `${here} of ${back} ${back === 1 ? 'piece' : 'pieces'} of ${sku} ${here === 1 ? 'is' : 'are'} free in stock. ${BY_HAND}`)
    }
    throw error
  }
}

/**
 * A person looked at the channel: it did ship. The order is shipped in Nexus too, so its sale counts again; the stock follows the
 * tick (above). Everything in one transaction under the locks of the ship step, so a second press finds nothing to do.
 * null = it is not such an order (any more). Throws StepRefused, with words, when the pieces are not here.
 */
export async function takeAsShipped(id: string, actor: string | null, takePieces = false): Promise<WentAnswer | null> {
  const by = actor ?? ACTION
  const after = nothingAfter()
  const answer = await prisma.$transaction(async (tx): Promise<WentAnswer | null> => {
    await lockOrderAndParcels(tx, id)
    const order = await suchOrder(tx, id)
    if (!order) return null
    const part = shippedWord(order) === 'PART'
    const products = productsOf(order)
    if (products.length) await tx.$executeRaw`SELECT nexus_lock_order_stock(${products}::text[], ${id})`
    const status = order.status !== 'CANCELLED' ? order.status : part ? 'PARTIALLY_SHIPPED' as const : 'SHIPPED' as const
    await tx.order.update({ where: { id }, data: { cancelledAt: null, status, ...(order.shippedAt ? {} : { shippedAt: new Date() }) } })
    let [took, look, marked] = [0, 0, 0]
    const moves: string[] = []
    if (!part) {
      const pieces = await piecesOf(tx, order)
      // What the cancel left on hold never came back on sale: it leaves now, as for every order that ships.
      for (const { productId, kept } of pieces) {
        if (!kept) continue
        const { taken } = await owedToOrder(tx, id, productId)
        addAfter(after, (await takeShippedUnitsInTx(tx, { orderId: id, shipped: new Map([[productId, taken + kept]]), actor: by, side: 'warehouse' })).after)
      }
      for (const piece of pieces) {
        if (!piece.back) continue
        if (takePieces && !piece.shared) {
          const out = await takeOut(tx, order, piece, by)
          moves.push(...out.committed.flatMap(({ movement }) => (movement.change < 0 ? [String(movement.id)] : [])))
          addAfter(after, out)
          took += piece.back
          continue
        }
        const settled = await settleOwedWithoutMovementInTx(tx, { orderId: id, productId: piece.productId })
        marked += settled
        if (piece.shared || settled === 0) look += piece.back
      }
    }
    await tx.auditLog.create({ data: {
      userId: actor, entityType: 'Order', entityId: id, action: ACTION, before: { status: order.status, cancelledAt: order.cancelledAt?.toISOString() ?? null }, after: { status, cancelledAt: null },
      metadata: { channel: order.channel, ...(part ? { part } : {}), piecesTakenOut: took, moves, ...(marked ? { piecesLeftAsCounted: marked, why: 'Not taken out: the number on the shelf stays as it is, and the order owes nothing more.' } : {}) },
    } })
    return { part, took, look }
  }, TX)
  if (answer) await afterOrderHoldsCommit(after)
  return answer
}

/**
 * The Undo of the stock step: each movement goes back by itself, once, to its own shelf (`referenceType: 'Undo'`, as in
 * change-history/undo.service.ts; the stock writer reads the two fields to give back the cost and the lot too). The order stays
 * shipped and keeps counting as taken, so no job takes the pieces a second time.
 */
export async function putPiecesBack(id: string, actor: string | null): Promise<{ back: number }> {
  const done: Array<{ input: StockMovementInput; result: StockMovementTxResult }> = []
  const back = await prisma.$transaction(async (tx) => {
    await lockOrderAndParcels(tx, id)
    const last = await tx.auditLog.findFirst({ where: { entityType: 'Order', entityId: id, action: ACTION }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { metadata: true } })
    const named = bag(last?.metadata).moves
    const ids = Array.isArray(named) ? named.filter((x): x is string => typeof x === 'string') : []
    const moves = ids.length ? await tx.stockMovement.findMany({ where: { id: { in: ids }, orderId: id, change: { lt: 0 } }, orderBy: [{ productId: 'asc' }, { id: 'asc' }] }) : []
    if (!moves.length) throw new StepRefused('NOTHING_TO_UNDO', 'No pieces of this order were taken out here.')
    await lockProductStock(tx, [...new Set(moves.map((m) => m.productId))].sort())
    const undone = new Set((await tx.stockMovement.findMany({ where: { referenceType: 'Undo', referenceId: { in: ids } }, select: { referenceId: true } })).map((m) => m.referenceId))
    for (const move of moves) {
      if (undone.has(move.id)) continue
      const input: StockMovementInput = {
        productId: move.productId, variationId: move.variationId ?? undefined, locationId: move.locationId ?? undefined, change: -move.change, reason: 'MANUAL_ADJUSTMENT', referenceType: 'Undo', referenceId: move.id, orderId: id,
        actor: actor ?? undefined, notes: 'Undo: these pieces of the order are on the shelf',
      }
      done.push({ input, result: await applyStockMovementInTx(tx, input) })
    }
    if (!done.length) throw new StepRefused('NOTHING_TO_UNDO', 'Somebody put these pieces back a moment ago. The stock is right already.')
    const units = done.reduce((n, { input }) => n + input.change, 0)
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Order', entityId: id, action: UNDONE, metadata: { piecesPutBack: units } } })
    return units
  }, TX)
  for (const { input, result } of done) await afterStockMovementCommit(input, result)
  return { back }
}
