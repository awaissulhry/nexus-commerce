import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { GONE } from '../serials/parts'
import { basketFacts, liveBaskets, type BasketFact } from './board-store'

/**
 * What left the house: a work order stays open after its shipment, and its baskets would stand at "Ready to ship" for ever. ONE rule for Production now, the
 * baskets' board, its number in the menu and the leader's list. A parcel on its way back is still
 * gone; it is here again once it was received, and so is a shipment that came back to being packed.
 *
 *   all of a size left    all its baskets are gone, also one that nobody scanned on to the end: a parcel handed over by hand leaves its basket where it was
 *   a part of it left     the ready baskets that hold so many garments: the ones Quality released first, then the oldest. Counted once over the whole size,
 *                         whoever asks: two teams with baskets of one size are told of different ones, and a basket that is still here stays
 */
type Db = FactoryClient | CommandTx

/** Baskets read at once: one read lists 600 at most, and of a size that left in part none may be missing. */
const CHUNK = 500

/** Of these sizes of work orders: how many garments left, and the ones that left whole. Asked with the question itself, never with a list of ids that grows. */
async function sentOf(db: Db, sizes: Prisma.WorkOrderSizeWhereInput): Promise<{ readonly sent: Map<string, number>; readonly gone: Set<string> }> {
  const rows = await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { shipment: GONE, workOrderSize: sizes }, _sum: { quantity: true } })
  const sent = new Map(rows.map((row) => [row.workOrderSizeId, row._sum.quantity ?? 0] as const))
  if (sent.size === 0) return { sent, gone: new Set() }
  // A part that was split off is counted in its parent.
  const made = await db.bundle.groupBy({ by: ['workOrderSizeId'], where: { status: 'ACTIVE', parentBundleId: null, workOrderSize: { is: { AND: [sizes, { shipmentLines: { some: { shipment: GONE } } }] } } }, _sum: { quantity: true } })
  return { sent, gone: new Set(made.flatMap((row) => ((sent.get(row.workOrderSizeId) ?? 0) >= Math.max(1, row._sum.quantity ?? 0) ? [row.workOrderSizeId] : []))) }
}

/** Without the baskets whose garments left. */
export async function notLeft<Fact extends Pick<BasketFact, 'bundleId' | 'workOrderSizeId'>>(db: Db, facts: readonly Fact[], now: Date): Promise<Fact[]> {
  const { sent, gone } = facts.length === 0 ? { sent: new Map<string, number>(), gone: new Set<string>() } : await sentOf(db, { id: { in: [...new Set(facts.map((fact) => fact.workOrderSizeId))] } })
  const partly = [...sent.keys()].filter((cell) => !gone.has(cell))
  // The whole size, not only what this reader was given.
  const ids = partly.length === 0 ? [] : (await db.bundle.findMany({ where: { workOrderSizeId: { in: partly }, status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })).map((row) => row.id)
  const whole: BasketFact[] = []
  for (let from = 0; from < ids.length; from += CHUNK) whole.push(...(await basketFacts(db as FactoryClient, { id: { in: ids.slice(from, from + CHUNK) } }, now, {}, true)).facts)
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
  const { sent, gone } = await sentOf(db, { bundles: { some: liveBaskets(where, finished) } })
  if (sent.size === 0) return where
  return { AND: [where, { OR: [{ workOrderSize: { is: { shipmentLines: { none: { shipment: GONE } } } } }, { workOrderSizeId: { in: [...sent.keys()].filter((cell) => !gone.has(cell)) } }] }] }
}
