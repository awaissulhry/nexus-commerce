import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { basketFacts, liveBaskets, type BasketFact } from './board-store'

/**
 * What left the house: a work order stays open after its shipment, and its baskets would stand at "Ready to ship" for ever. ONE rule for Production now, the
 * baskets' board, its number in the menu and the leader's list. A shipment that came back to being packed counts no more.
 *
 *   all of a size left    all its baskets are gone, also one that nobody scanned on to the end: a parcel handed over by hand leaves its basket where it was
 *   a part of it left     the ready baskets that hold so many garments: the ones Quality released first, then the oldest. Counted once over the whole size,
 *                         whoever asks: two teams with baskets of one size are told of different ones, and a basket that is still here stays
 */
type Db = FactoryClient | CommandTx

/** A shipment that is out of the house. */
const LEFT = { status: { in: ['SHIPPED', 'DELIVERED'] } } satisfies Prisma.ShipmentWhereInput
/** Sizes read at once: one read lists 600 baskets at most, and here none may be missing. */
const SIZES_AT_ONCE = 20

/** Of these sizes of work orders: how many garments left, and the ones that left whole. */
async function sentOf(db: Db, cells: readonly string[]): Promise<{ readonly sent: Map<string, number>; readonly gone: Set<string> }> {
  const rows = cells.length === 0 ? [] : await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: [...new Set(cells)] }, shipment: LEFT }, _sum: { quantity: true } })
  const sent = new Map(rows.flatMap((row) => ((row._sum.quantity ?? 0) > 0 ? [[row.workOrderSizeId, row._sum.quantity!] as const] : [])))
  if (sent.size === 0) return { sent, gone: new Set() }
  // A part that was split off is counted in its parent.
  const made = await db.bundle.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: [...sent.keys()] }, status: 'ACTIVE', parentBundleId: null }, _sum: { quantity: true } })
  return { sent, gone: new Set(made.flatMap((row) => (sent.get(row.workOrderSizeId)! >= (row._sum.quantity ?? 0) ? [row.workOrderSizeId] : []))) }
}

/** Without the baskets whose garments left. */
export async function notLeft<Fact extends Pick<BasketFact, 'bundleId' | 'workOrderSizeId'>>(db: Db, facts: readonly Fact[], now: Date): Promise<Fact[]> {
  const { sent, gone } = await sentOf(db, facts.map((fact) => fact.workOrderSizeId))
  const partly = [...sent.keys()].filter((cell) => !gone.has(cell))
  // The whole size, not only what this reader was given.
  const whole: BasketFact[] = []
  for (let from = 0; from < partly.length; from += SIZES_AT_ONCE) {
    whole.push(...(await basketFacts(db as FactoryClient, { workOrderSizeId: { in: partly.slice(from, from + SIZES_AT_ONCE) } }, now, {}, true)).facts)
  }
  const left = new Set<string>()
  const released = (fact: BasketFact): number => (fact.waitsRelease || fact.orderCheck !== null ? 1 : 0)
  for (const cell of partly) {
    let open = sent.get(cell)!
    for (const basket of whole.filter((fact) => fact.workOrderSizeId === cell && fact.ready && fact.garments > 0).sort((a, b) => released(a) - released(b))) {
      if (basket.garments > open) continue
      left.add(basket.bundleId)
      open -= basket.garments
    }
  }
  return facts.filter((fact) => !gone.has(fact.workOrderSizeId) && !left.has(fact.bundleId))
}

/**
 * The same as a question to the database, for a read that lists the oldest baskets first and stops at a number (board-store BASKETS_MAX): the baskets of a
 * size that left whole are not asked for, else they fill the list for ever and the board of a busy house looks empty. What left in part is taken away after
 * the read (notLeft).
 */
export async function stillHere(db: Db, where: Prisma.BundleWhereInput, finished = false): Promise<Prisma.BundleWhereInput> {
  const rows = await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { shipment: LEFT, workOrderSize: { bundles: { some: liveBaskets(where, finished) } } } })
  if (rows.length === 0) return where
  const cells = rows.map((row) => row.workOrderSizeId)
  const { gone } = await sentOf(db, cells)
  return { AND: [where, { OR: [{ workOrderSize: { is: { shipmentLines: { none: { shipment: LEFT } } } } }, { workOrderSizeId: { in: cells.filter((cell) => !gone.has(cell)) } }] }] }
}
