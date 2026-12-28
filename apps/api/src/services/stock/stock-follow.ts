/**
 * What stands beside the number follows the number: the cost layers (what the pieces cost), the lots (which batch) and the bins
 * (where they lie). The one stock writer calls this for every movement, in its own transaction and under the product's lock.
 *
 * Before 2026-12-25 only a sale, a write-off and a receipt touched them. A receipt taken back, a count, a number set by hand, a
 * returned piece changed the shelf and left the rest: 100 pieces typed in by mistake and taken back stayed in the year-end
 * value, a later sale used their price, and a returned piece was sold again at a cost of 0.
 *
 * The rule: after every movement the layers of a product hold as many pieces as its own warehouses and its transfers under way.
 *
 *   down   sale, write-off, sent to FBA      use up layers, cost of the goods on the movement (as before)
 *          count, set by hand, channel       the same: the pieces are gone from the books
 *          receipt or restock taken back     the layer THAT receipt made gets smaller; what of it was sold already comes out of
 *                                            the oldest open layer. No cost of goods: nothing was sold
 *   up     receipt                           a layer at the cost of the goods (as before)
 *          return, cancelled order, Undo     a layer at the cost the piece left with
 *          count, set by hand, channel       a layer at the average, else the typed cost, else the newest layer; no cost known
 *                                            at all = 0 and marked NO_COST, so that it is found
 *   none   a transfer between own warehouses, FBA and Shopify mirrors, corrections of the books at start-up
 *
 * Lots and bins: loose pieces leave first. What the shelf cannot hold any more leaves the bin with the most pieces (the one the
 * pick list names) and the lot that ends first.
 */
import type { Prisma } from '@prisma/client'
import { consumeLayersInTx, layerCents, LAYER_COST, recomputeWacInTx } from '../cost-layers.service.js'

type Tx = Prisma.TransactionClient

/** A receipt, or an import, that is taken back: the movements that booked it (newest first), and the lot and bin its pieces went into. */
export interface TakesBack {
  movementIds: readonly string[]
  lots?: ReadonlyArray<{ lotNumber: string; units: number }>
  bins?: ReadonlyArray<{ binCode: string; units: number }>
}

const RECEIPTS: ReadonlySet<string> = new Set(['INBOUND_RECEIVED', 'SUPPLIER_DELIVERY', 'MANUFACTURING_OUTPUT'])
/** A number over the books, up or down. */
const BY_HAND: ReadonlySet<string> = new Set(['MANUAL_ADJUSTMENT', 'INVENTORY_COUNT', 'CHANNEL_STOCK_RECONCILIATION'])
/** Pieces that left and came back. */
const COMES_BACK: ReadonlySet<string> = new Set(['RETURN_RESTOCKED', 'ORDER_CANCELLED', 'ORDER_REFUNDED'])
/** The pieces only change their place: still ours, still in their lot. */
const MOVES: ReadonlySet<string> = new Set(['TRANSFER_OUT', 'TRANSFER_IN'])
/**
 * How the note of a layer starts that no delivery made: a returned piece, a count, a number set by hand. Readers that want what
 * the last delivery really cost (the price floor, pricing-engine.service.ts) leave these out.
 */
export const NO_RECEIPT = 'No receipt: '
const NO_RECEIPT_WORDS: Record<string, string> = {
  MANUAL_ADJUSTMENT: 'set by hand', INVENTORY_COUNT: 'counted', CHANNEL_STOCK_RECONCILIATION: 'the number of a channel',
  RETURN_RESTOCKED: 'returned', ORDER_REFUNDED: 'returned', ORDER_CANCELLED: 'the order was cancelled',
}
export const noReceiptNote = (reason: string): string => `${NO_RECEIPT}${NO_RECEIPT_WORDS[reason] ?? reason}`

const LEFT_WITH_ORDER = ['ORDER_PLACED', 'RESERVATION_CONSUMED'] as const

export type LayerStep = 'use-up' | 'take-back' | 'give-back' | 'none'

/** Pure. What the layers do for a movement the writer's own two rules (sale or write-off, receipt) do not cover. */
export function layerStepOf(reason: string, change: number): LayerStep {
  if (change < 0) return RECEIPTS.has(reason) || reason === 'RETURN_RESTOCKED' ? 'take-back' : BY_HAND.has(reason) ? 'use-up' : 'none'
  return BY_HAND.has(reason) || COMES_BACK.has(reason) ? 'give-back' : 'none'
}

export interface Followed {
  productId: string
  locationId: string
  change: number
  reason: string
  referenceType?: string
  referenceId?: string
  orderId?: string
  notes?: string
  /** Shared stock: the order of the business that borrows, when the movement is its. */
  consumerOrderRef?: string | null
}

export interface LayerPieces { id: string; stockMovementId: string | null; unitsReceived: number; unitsRemaining: number }

/**
 * Pure. Which layers get smaller when `units` pieces of these receipts were never there: the layers of the receipts first (in the
 * order given; received and remaining), then, for the pieces of them that were sold already, the oldest open layers.
 * `layers`: oldest first. `uncovered`: pieces that no layer holds.
 */
export function planTakeBack(layers: readonly LayerPieces[], units: number, movementIds: readonly string[]): { changed: LayerPieces[]; uncovered: number } {
  const now = layers.map(({ id, stockMovementId, unitsReceived, unitsRemaining }) => ({ id, stockMovementId, unitsReceived, unitsRemaining }))
  const own = now.filter((l) => l.stockMovementId !== null && movementIds.includes(l.stockMovementId))
    .sort((a, b) => movementIds.indexOf(a.stockMovementId!) - movementIds.indexOf(b.stockMovementId!))
  let open = units
  let rest = 0
  for (const layer of own) {
    const take = Math.min(open, layer.unitsReceived)
    const here = Math.min(take, layer.unitsRemaining)
    layer.unitsReceived -= take
    layer.unitsRemaining -= here
    open -= take
    rest += take - here
  }
  rest += open
  for (const layer of now) {
    const take = Math.min(rest, layer.unitsRemaining)
    layer.unitsRemaining -= take
    rest -= take
  }
  return { changed: now.filter((l, i) => l.unitsReceived !== layers[i].unitsReceived || l.unitsRemaining !== layers[i].unitsRemaining), uncovered: rest }
}

/** Pieces of a receipt that is taken back leave its own layers; what of them was sold already, the oldest open layers. Returns the pieces no layer held. */
export async function takeBackLayersInTx(tx: Tx, productId: string, units: number, movementIds: readonly string[]): Promise<number> {
  const layers = await tx.stockCostLayer.findMany({
    where: { productId, OR: [{ unitsRemaining: { gt: 0 } }, { stockMovementId: { in: [...movementIds] }, unitsReceived: { gt: 0 } }] },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], select: { id: true, stockMovementId: true, unitsReceived: true, unitsRemaining: true },
  })
  const { changed, uncovered } = planTakeBack(layers, units, movementIds)
  for (const l of changed) {
    // A layer that is empty now was never received: nothing about its cost is left to find out.
    await tx.stockCostLayer.update({ where: { id: l.id }, data: { unitsReceived: l.unitsReceived, unitsRemaining: l.unitsRemaining, ...(l.unitsReceived === 0 ? { costUnsure: null } : {}) } })
  }
  await recomputeWacInTx(tx, productId)
  return uncovered
}

/** The movement whose pieces come back, when it is known: what they cost when they left, and from which lot. */
async function whereItLeft(tx: Tx, m: Followed, takesBack?: TakesBack): Promise<{ unitCents: number | null; lotId: string | null }> {
  const select = { change: true, cogsCents: true, lotId: true } as const
  let left: Array<{ change: number; cogsCents: number | null; lotId: string | null }> = []
  if (takesBack) {
    left = await tx.stockMovement.findMany({ where: { id: { in: [...takesBack.movementIds] }, productId: m.productId }, select })
  } else if (m.consumerOrderRef) {
    left = await tx.stockMovement.findMany({ where: { consumerOrderRef: m.consumerOrderRef, productId: m.productId, change: { lt: 0 }, reason: { in: [...LEFT_WITH_ORDER] } }, select })
  } else if ((m.referenceType === 'Undo' || m.referenceType === 'StockMovement') && m.referenceId) {
    left = await tx.stockMovement.findMany({ where: { id: m.referenceId, productId: m.productId }, select })
  } else if (m.notes === '[UNDO]') {
    // The page's Undo writes the number before back; it names no step, so it is the newest one of the same size here.
    left = await tx.stockMovement.findMany({
      where: { productId: m.productId, locationId: m.locationId, change: -m.change }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select,
    })
  } else {
    const orderId = m.orderId
      ?? (m.referenceType === 'Return' && m.referenceId ? (await tx.return.findUnique({ where: { id: m.referenceId }, select: { orderId: true } }))?.orderId : null)
    if (orderId) {
      left = await tx.stockMovement.findMany({ where: { orderId, productId: m.productId, change: { lt: 0 }, reason: { in: [...LEFT_WITH_ORDER] } }, select })
    }
  }
  const known = left.filter((row) => row.change < 0 && (row.cogsCents ?? 0) > 0)
  const units = known.reduce((sum, row) => sum - row.change, 0)
  return {
    unitCents: units > 0 ? Math.round(known.reduce((sum, row) => sum + row.cogsCents!, 0) / units) : null,
    lotId: left.length === 1 ? left[0].lotId : null,
  }
}

/** What a piece costs that appears without a receipt: the average of what lies here, else the typed cost, else what the newest one cost. */
export async function costWithoutReceipt(tx: Tx, productId: string): Promise<{ cents: number; unsure: 'NO_COST' | null }> {
  const product = await tx.product.findUnique({ where: { id: productId }, select: { weightedAvgCostCents: true, costPrice: true } })
  const open = await tx.stockCostLayer.count({ where: { productId, unitsRemaining: { gt: 0 } } })
  // With open layers an average of 0 is a real one: free of charge.
  if (open > 0 && product?.weightedAvgCostCents != null) return { cents: product.weightedAvgCostCents, unsure: null }
  const typed = Math.round(Number(product?.costPrice ?? 0) * 100)
  if (typed > 0) return { cents: typed, unsure: null }
  const newest = await tx.stockCostLayer.findFirst({
    where: { productId, unitsReceived: { gt: 0 }, costUnsure: null }, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], select: LAYER_COST,
  })
  const last = newest ? layerCents(newest) : 0
  return last > 0 ? { cents: last, unsure: null } : { cents: 0, unsure: 'NO_COST' }
}

/** The layers of a movement down. Answers the cost of the goods, or null when nothing was sold, written off or counted away. */
export async function layersDownInTx(tx: Tx, m: Followed, takesBack?: TakesBack): Promise<number | null> {
  const units = -m.change
  const step = layerStepOf(m.reason, m.change)
  if (step === 'none') return null
  const undone = m.referenceType === 'Undo' && m.referenceId ? m.referenceId : null
  if (step === 'take-back' || undone || takesBack) {
    let ids = takesBack?.movementIds ?? (undone ? [undone] : [])
    if (!takesBack && !undone && m.referenceType === 'Return' && m.referenceId) {
      const booked = await tx.stockMovement.findMany({
        where: { productId: m.productId, referenceType: 'Return', referenceId: m.referenceId, reason: 'RETURN_RESTOCKED', change: { gt: 0 } },
        orderBy: { createdAt: 'desc' }, select: { id: true },
      })
      ids = booked.map((row) => row.id)
    }
    await takeBackLayersInTx(tx, m.productId, units, ids)
    return null
  }
  return (await consumeLayersInTx(tx, { productId: m.productId, units })).cogsCents
}

/** For a movement up that is no receipt: what its layer costs, and the lot its pieces left. Null when it makes no layer. */
export async function layerUpInTx(tx: Tx, m: Followed, takesBack?: TakesBack): Promise<{ unitCostCents: number; unsure: string | null; lotId: string | null } | null> {
  if (layerStepOf(m.reason, m.change) !== 'give-back') return null
  const from = await whereItLeft(tx, m, takesBack)
  if (from.unitCents !== null) return { unitCostCents: from.unitCents, unsure: null, lotId: from.lotId }
  const cost = await costWithoutReceipt(tx, m.productId)
  return { unitCostCents: cost.cents, unsure: cost.unsure, lotId: from.lotId }
}

/** Pieces that come back go into the lot they left, never above what the lot received. True when they did. */
export async function backIntoLotInTx(tx: Tx, lotId: string, units: number): Promise<boolean> {
  const lot = await tx.lot.findUnique({ where: { id: lotId }, select: { unitsRemaining: true, unitsReceived: true } })
  if (!lot || lot.unitsRemaining + units > lot.unitsReceived) return false
  await tx.lot.update({ where: { id: lotId }, data: { unitsRemaining: lot.unitsRemaining + units } })
  return true
}

/** After a movement down: no bin holds more than its shelf, and the bin of a receipt taken back is the first to give. */
export async function binsDownInTx(tx: Tx, stockLevelId: string, quantityAfter: number, bins: TakesBack['bins'] = []): Promise<void> {
  const rows = await tx.stockBinQuantity.findMany({ where: { stockLevelId, quantity: { gt: 0 } }, select: { id: true, quantity: true, bin: { select: { code: true } } } })
  if (rows.length === 0) return
  const after = new Map(rows.map((row) => [row.id, row.quantity] as const))
  for (const { binCode, units } of bins) {
    const row = rows.find((r) => r.bin.code === binCode.trim())
    if (row) after.set(row.id, Math.max(0, after.get(row.id)! - units))
  }
  let over = [...after.values()].reduce((sum, n) => sum + n, 0) - quantityAfter
  while (over > 0) {
    const [id, most] = [...after].reduce((a, b) => (b[1] > a[1] ? b : a))
    const take = Math.min(over, most)
    after.set(id, most - take)
    over -= take
  }
  for (const row of rows) {
    const quantity = after.get(row.id)!
    if (quantity !== row.quantity) await tx.stockBinQuantity.update({ where: { id: row.id }, data: { quantity, lastUpdatedAt: new Date() } })
  }
}

/** After a movement down that names no lot: the lots of a receipt taken back get smaller, then no more pieces stand in lots than we own. */
export async function lotsDownInTx(tx: Tx, m: Pick<Followed, 'productId' | 'reason'>, onShelves: number, lots: TakesBack['lots'] = []): Promise<void> {
  if (MOVES.has(m.reason)) return
  const rows = await tx.lot.findMany({
    where: { productId: m.productId, unitsRemaining: { gt: 0 } },
    orderBy: [{ expiresAt: 'asc' }, { receivedAt: 'asc' }],
    select: { id: true, lotNumber: true, unitsReceived: true, unitsRemaining: true, recalls: { where: { status: 'OPEN' }, select: { id: true }, take: 1 } },
  })
  if (rows.length === 0) return
  for (const { lotNumber, units } of lots) {
    const row = rows.find((r) => r.lotNumber === lotNumber.trim())
    if (!row) continue
    const back = Math.min(units, row.unitsReceived)
    row.unitsReceived -= back
    row.unitsRemaining = Math.min(row.unitsReceived, Math.max(0, row.unitsRemaining - back))
    await tx.lot.update({ where: { id: row.id }, data: { unitsReceived: row.unitsReceived, unitsRemaining: row.unitsRemaining } })
  }
  let over = rows.reduce((sum, row) => sum + row.unitsRemaining, 0) - onShelves
  if (over <= 0) return
  // Pieces on their way between two of our warehouses stand on no shelf and are still ours.
  const { inTransitForRows } = await import('./stock-transfer.service.js')
  over -= (await inTransitForRows(tx, [m.productId])).get(m.productId) ?? 0
  // A recalled lot gives last: its pieces lie apart, and the recall still has to find them.
  for (const row of [...rows].sort((a, b) => a.recalls.length - b.recalls.length)) {
    if (over <= 0) break
    const take = Math.min(over, row.unitsRemaining)
    if (take === 0) continue
    await tx.lot.update({ where: { id: row.id }, data: { unitsRemaining: row.unitsRemaining - take } })
    over -= take
  }
}
