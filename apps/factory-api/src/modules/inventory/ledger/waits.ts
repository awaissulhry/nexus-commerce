import type { Prisma } from '@nexus/factory-db'
import { priceIsSaid, type NoInvoice } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { Dec, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'

/**
 * Goods whose price is not known yet have no value: not even the usual cost of their material. A price that is written later gives them theirs; had the
 * usual cost stood for it, the stock would keep a figure that nobody paid. So the ledger asks here before it takes the usual cost:
 *
 *   by lot       the delivery the lot came with has no price: every move of the lot waits, also of a lot split from it or brought from it to another plant
 *   not by lot   the move of the delivery itself waits. What leaves afterwards takes the usual cost while enough of what lies there has a value; what
 *                leaves beyond that is out of the goods that wait, and waits with them
 */

/**
 * The moves that still wait for a value. Goods that were taken back before they had one never get it: their move and its way back are nothing together,
 * so nobody waits for them, and the last close of a month does not either.
 */
export const STILL_WITHOUT_VALUE = {
  valuations: { none: {} },
  reversals: { none: { valuations: { none: {} } } },
  OR: [{ reversalOfId: null }, { reversalOf: { is: { valuations: { some: {} } } } }],
} as const satisfies Prisma.StockMoveWhereInput

export interface WaitingMove {
  readonly id: string
  readonly siteId: string
  readonly itemId: string
  readonly lotId: string | null
  readonly toLocationId: string | null
  readonly baseQuantity: { toString(): string }
  readonly receiptLineId?: string | null
}

/** The price of an order line stands: it is known, or no invoice comes for its goods, and the order that was written with it is not waiting for the end of the Undo or for somebody's yes. */
export const priceStands = (line: { readonly unitPrice: { toString(): string }; readonly noInvoice: NoInvoice | null; readonly purchaseOrder: { readonly revision: number; readonly status: string } }): boolean =>
  priceIsSaid(line) && !(line.purchaseOrder.revision === 1 && (line.purchaseOrder.status === 'DRAFT' || line.purchaseOrder.status === 'PENDING_APPROVAL'))

const ids = (values: Iterable<string | null | undefined>): string[] => [...new Set([...values].filter((value): value is string => typeof value === 'string'))]
/** A lot goes from plant to plant a few times at most: the search ends there. */
const PLANTS = 10

/** The lots these came from, by transfer: each lot with the first of its line, and that one's delivery line. */
async function deliveryOfLots(tx: CommandTx, lotIds: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  let asked = new Map(lotIds.map((id) => [id, [id]]))
  for (let step = 0; asked.size > 0 && step < PLANTS; step += 1) {
    const lots = await tx.lot.findMany({ where: { id: { in: [...asked.keys()] } }, select: { id: true, receiptLineId: true } })
    for (const lot of lots) if (lot.receiptLineId) for (const start of asked.get(lot.id) ?? []) found.set(start, lot.receiptLineId)
    const without = lots.filter((lot) => !lot.receiptLineId).map((lot) => lot.id)
    const came = without.length === 0 ? [] : await tx.transferLine.findMany({ where: { toLotId: { in: without }, lotId: { not: null } }, select: { lotId: true, toLotId: true } })
    const next = new Map<string, string[]>()
    for (const line of came) next.set(line.lotId!, [...(next.get(line.lotId!) ?? []), ...(asked.get(line.toLotId!) ?? [])])
    asked = next
  }
  return found
}

/** The lots that lie at other plants now and came from these, by transfer. */
export async function lotsSentOn(tx: Pick<CommandTx, 'transferLine'>, lotIds: readonly string[]): Promise<string[]> {
  const all = new Set(lotIds)
  let from = [...all]
  for (let step = 0; from.length > 0 && step < PLANTS; step += 1) {
    const sent = await tx.transferLine.findMany({ where: { lotId: { in: from }, toLotId: { not: null } }, select: { toLotId: true } })
    from = ids(sent.map((line) => line.toLotId)).filter((id) => !all.has(id))
    for (const id of from) all.add(id)
  }
  return [...all]
}

/**
 * Whether presents came to this shelf, of a thing that is not kept by lot. They lie among goods that were paid, so what leaves is some of both: at the
 * average of the shelf, not at the usual cost, else more would leave than ever came in.
 */
export async function presentsOnShelf(tx: CommandTx, moves: readonly WaitingMove[]): Promise<(move: WaitingMove) => boolean> {
  const leaving = moves.filter((move) => move.lotId === null && move.toLocationId === null)
  if (leaving.length === 0) return () => false
  // By what they are worth, not by what their order says: goods that get a price later, for they were no present after all, lie here at 0 as before.
  const lines = await tx.$queryRaw<{ siteId: string; itemId: string }[]>`
    SELECT DISTINCT v."siteId", v."itemId" FROM "StockValuation" v
      JOIN "StockMove" m ON m."tenantId" = v."tenantId" AND m.id = v."moveId"
     WHERE v."lotId" IS NULL AND v."unitCost" = 0 AND v.quantity > 0 AND m."receiptLineId" IS NOT NULL
       AND v."itemId" = ANY(${ids(leaving.map((move) => move.itemId))}::uuid[]) AND v."siteId" = ANY(${ids(leaving.map((move) => move.siteId))}::uuid[])
       AND NOT EXISTS (SELECT 1 FROM "StockMove" back WHERE back."tenantId" = m."tenantId" AND back."reversalOfId" = m.id)`
  const shelves = new Set(lines.map((line) => `${line.siteId}|${line.itemId}`))
  return (move) => move.lotId === null && move.toLocationId === null && shelves.has(`${move.siteId}|${move.itemId}`)
}

/**
 * What a thing that is not kept by lot leaves at when it has no usual cost, or when presents lie among it: the average of what lies there, for as much of it as has a value. So what
 * leaves of a present is worth 0 as well, and nobody waits for a cost that will never come. Asked in the order the moves are valued.
 */
export async function averageOnShelf(tx: CommandTx, moves: readonly WaitingMove[]): Promise<(move: WaitingMove) => string | null> {
  const leaving = moves.filter((move) => move.lotId === null && move.toLocationId === null)
  if (leaving.length === 0) return () => null
  const rows = await tx.$queryRaw<{ siteId: string; itemId: string; quantity: string; value: string }[]>`
    SELECT v."siteId", v."itemId", sum(v.quantity)::text AS quantity, sum(v.quantity * v."unitCost")::text AS value FROM "StockValuation" v
     WHERE v."lotId" IS NULL AND v."itemId" = ANY(${ids(leaving.map((move) => move.itemId))}::uuid[]) AND v."siteId" = ANY(${ids(leaving.map((move) => move.siteId))}::uuid[])
     GROUP BY v."siteId", v."itemId" HAVING sum(v.quantity) > 0`
  const shelf = new Map(rows.map((row) => [`${row.siteId}|${row.itemId}`, { left: new Dec(row.quantity), cost: Dec.max(0, new Dec(row.value).dividedBy(row.quantity)).toFixed(6) }]))
  return (move) => {
    const here = move.lotId === null && move.toLocationId === null ? shelf.get(`${move.siteId}|${move.itemId}`) : undefined
    if (!here) return null
    const left = here.left.minus(new Dec(move.baseQuantity.toString()).abs())
    if (left.isNegative()) return null
    here.left = left
    return here.cost
  }
}

/** Tells of each of these moves whether its goods wait for their price. Asked in the order the moves are valued: what one takes, the next cannot. */
export async function waitsForPrice(tx: CommandTx, moves: readonly WaitingMove[]): Promise<(move: WaitingMove) => boolean> {
  const byLot = await deliveryOfLots(tx, ids(moves.map((move) => move.lotId)))
  const lineIds = ids([...moves.map((move) => move.receiptLineId), ...byLot.values()])
  const lines = await tx.goodsReceiptLine.findMany({
    where: { id: { in: lineIds }, receipt: { is: { kind: { not: 'CUSTOMER_SUPPLIED' } } } },
    select: { id: true, purchaseOrderLine: { select: { unitPrice: true, noInvoice: true, purchaseOrder: { select: { revision: true, status: true } } } } },
  })
  const open = new Set(lines.filter(({ purchaseOrderLine: line }) => !line || !priceStands(line)).map((line) => line.id))

  // What is not kept by lot and leaves: only where goods of the material wait.
  const pools = new Map<string, Decimal>()
  const poolOf = (move: WaitingMove) => `${move.siteId}|${move.itemId}`
  const leaving = moves.filter((move) => move.lotId === null && move.toLocationId === null)
  if (leaving.length > 0) {
    const waiting = await tx.$queryRaw<{ siteId: string; itemId: string }[]>`
      SELECT DISTINCT m."siteId", m."itemId" FROM "StockMove" m
       WHERE m."itemId" = ANY(${ids(leaving.map((move) => move.itemId))}::uuid[]) AND m."siteId" = ANY(${ids(leaving.map((move) => move.siteId))}::uuid[])
         AND m."lotId" IS NULL AND m.reason = 'RECEIPT' AND m."receiptLineId" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "StockValuation" v WHERE v."tenantId" = m."tenantId" AND v."moveId" = m.id)
         AND NOT EXISTS (SELECT 1 FROM "StockMove" back WHERE back."tenantId" = m."tenantId" AND back."reversalOfId" = m.id)`
    for (const { siteId, itemId } of waiting) {
      const { _sum } = await tx.stockValuation.aggregate({ where: { siteId, itemId, lotId: null }, _sum: { quantity: true } })
      pools.set(`${siteId}|${itemId}`, new Dec(_sum.quantity?.toString() ?? '0'))
    }
  }

  return (move) => {
    if (move.lotId) {
      const line = byLot.get(move.lotId)
      return line !== undefined && open.has(line)
    }
    if (move.receiptLineId && move.toLocationId !== null) return open.has(move.receiptLineId)
    const pool = move.toLocationId === null ? pools.get(poolOf(move)) : undefined
    if (pool === undefined) return false
    const left = pool.minus(new Dec(move.baseQuantity.toString()).abs())
    if (left.isNegative()) return true
    pools.set(poolOf(move), left)
    return false
  }
}
