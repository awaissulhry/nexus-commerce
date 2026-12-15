/**
 * FBA v3 X07 (lane F, FB-3c) — urgent SKUs on Inbound › Arrivals. A shipment is urgent when one of its lines' SKUs is
 * Out or Critical in the supply status (own OR Amazon: the SKU's combined level, FB-3). No DB change: the levels come
 * from the one supply read (readSupplyStatuses), joined on the lines' productId.
 *
 *   urgentSkus per shipment  { out, critical, skus: [{ productId, sku, level }] }   (worst first, then SKU)
 *   ?urgent=1                only shipments with out + critical > 0 (every page, not only the one shown)
 *   sortBy=urgent            Out count, then Critical count, then ETA (soonest; no ETA last), then newest
 *   kpis lateUrgent          late shipments (the 'late' ETA bucket) that carry an urgent SKU ("2 late · 1 urgent")
 *
 * The supply read can be off (NEXUS_DISABLE_SUPPLY_STATUS=1) or fail: then urgentSkus is null, ?urgent=1 and the urgent
 * sort are ignored (the list stays whole and readable) and `urgentRead` says why. Read only: nothing here writes.
 */
import prisma from '../../db.js'
import type { SupplyLevel } from '@nexus/shared/supply-status'
import { readSupplyStatuses, supplyStatusDisabled, SUPPLY_DISABLED_WORDS, type SupplyStatusDeps } from './supply-status.service.js'

export type UrgentLevel = Extract<SupplyLevel, 'OUT' | 'CRITICAL'>
export interface UrgentSku { productId: string; sku: string; level: UrgentLevel }
export interface UrgentSkus { out: number; critical: number; skus: UrgentSku[] }
/** Why urgentSkus is null on this read (null: it was read). */
export type UrgentReadNote = { state: 'OFF' | 'FAILED'; words: string } | null

/** The most shipments the urgent sort ranks in one read (inbound shipments are few; beyond it: ETA order). */
export const URGENT_SORT_MAX = 2_000

export interface UrgentLevels { levels: Map<string, UrgentSku>; note: UrgentReadNote }

/** Every Out / Critical SKU now (one supply read). Off or failed → an empty map and a note; never throws. */
export async function readUrgentLevels(opts: { now?: Date } = {}, deps?: SupplyStatusDeps): Promise<UrgentLevels> {
  if (supplyStatusDisabled()) return { levels: new Map(), note: { state: 'OFF', words: SUPPLY_DISABLED_WORDS } }
  try {
    const read = await readSupplyStatuses({ now: opts.now }, deps)
    const levels = new Map<string, UrgentSku>()
    for (const s of read.statuses) {
      if (s.level === 'OUT' || s.level === 'CRITICAL') levels.set(s.productId, { productId: s.productId, sku: s.sku, level: s.level })
    }
    return { levels, note: null }
  } catch (err) {
    return { levels: new Map(), note: { state: 'FAILED', words: `The supply status could not be read: ${err instanceof Error ? err.message : String(err)}` } }
  }
}

/** One shipment's urgent SKUs from its lines (each SKU once, Out first, then SKU). */
export function urgentOf(lines: ReadonlyArray<{ productId: string | null }>, levels: ReadonlyMap<string, UrgentSku>): UrgentSkus {
  const seen = new Map<string, UrgentSku>()
  for (const l of lines) {
    const hit = l.productId ? levels.get(l.productId) : undefined
    if (hit) seen.set(hit.productId, hit)
  }
  const skus = [...seen.values()].sort((a, b) => (a.level === b.level ? a.sku.localeCompare(b.sku) : a.level === 'OUT' ? -1 : 1))
  return { out: skus.filter((s) => s.level === 'OUT').length, critical: skus.filter((s) => s.level === 'CRITICAL').length, skus }
}

/** The urgent sort: more Out first, then more Critical, then ETA soonest (no ETA last), then newest. */
export function compareUrgent(
  a: { urgent: UrgentSkus; expectedAt: Date | null; createdAt: Date; id: string },
  b: { urgent: UrgentSkus; expectedAt: Date | null; createdAt: Date; id: string },
): number {
  return (
    b.urgent.out - a.urgent.out ||
    b.urgent.critical - a.urgent.critical ||
    (a.expectedAt?.getTime() ?? Infinity) - (b.expectedAt?.getTime() ?? Infinity) ||
    b.createdAt.getTime() - a.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  )
}

/**
 * The urgent sort over EVERY shipment that matches `where` (not only one page): the ids of page `page`, in order, and
 * the total. More than URGENT_SORT_MAX matches → null (the caller keeps its own order).
 */
export async function urgentPageIds(
  where: object, levels: ReadonlyMap<string, UrgentSku>, page: number, pageSize: number,
): Promise<{ ids: string[]; total: number } | null> {
  const rows = await prisma.inboundShipment.findMany({
    where: where as never,
    select: { id: true, expectedAt: true, createdAt: true, items: { select: { productId: true } } },
    take: URGENT_SORT_MAX + 1,
  })
  if (rows.length > URGENT_SORT_MAX) return null
  const ranked = rows.map((r) => ({ ...r, urgent: urgentOf(r.items, levels) })).sort(compareUrgent)
  const start = (page - 1) * pageSize
  return { ids: ranked.slice(start, start + pageSize).map((r) => r.id), total: ranked.length }
}

/** The ids of every urgent SKU (the ?urgent=1 filter's line match). */
export const urgentProductIds = (levels: ReadonlyMap<string, UrgentSku>): string[] => [...levels.keys()]

/**
 * kpis `lateUrgent`: late shipments (ETA before today, not received) that carry an urgent SKU; null when the supply
 * status is off or failed. `late` is the same 'late' ETA bucket the Arriving bar and the list filter use.
 */
export async function lateUrgentCount(late: object, opts: { now?: Date } = {}, deps?: SupplyStatusDeps): Promise<number | null> {
  const { levels, note } = await readUrgentLevels(opts, deps)
  if (note) return null
  if (levels.size === 0) return 0
  return prisma.inboundShipment.count({
    where: { AND: [{ deletedAt: null }, late as never, { items: { some: { productId: { in: urgentProductIds(levels) } } } }] },
  })
}
