/**
 * What one piece cost at the end of a past day, for the value of the stock of that day (Stock › Movements and Stock › Valuation,
 * "As of a date"). In euro cents, without VAT, by the same rule as today's value: the cost typed for the product, else the average of the
 * goods received (`presentCostCents`).
 *
 *   DAY     known for that day: a change of the cost was noted (audit log: product sheet, costs page, orders to suppliers), or, for a
 *           product without any typed cost, what its last delivery up to that day cost
 *   TODAY   nobody noted what it was: today's cost, and the page says for how many pieces
 *   null    no cost is known at all: such pieces are counted and never valued at 0
 *
 * The first change AFTER the day says what stood there before it. Else the last one UP TO the day must still be today's cost; when it is
 * not, somebody changed it on a way that notes nothing, and nobody knows when: then it is today's cost, and said so.
 * The layers of a past moment cannot be read again (what is used up is gone), so the sum of the cost layers is no help here.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { layerCents, LAYER_COST } from '../cost-layers.service.js'
import { presentCostCents } from '../numbers/products.js'
import { NO_RECEIPT } from './stock-follow.js'

export interface PastCost { cents: number; how: 'DAY' | 'TODAY' }
/** One noted change of a cost. `undefined`: the note does not say. null or 0: no cost was typed. */
export interface NotedCost { at: Date; before: number | null | undefined; after: number | null | undefined }

/** Pure. `noted` oldest first; `typed`: today's typed cost, `present`: today's cost by the rule above, `delivered`: the last delivery up to the day. */
export function costOnDay(asOf: Date, noted: readonly NotedCost[], today: { typed: number | null; present: number | null }, delivered: number | null): PastCost | null {
  const now = (): PastCost | null => (today.present ? { cents: today.present, how: 'TODAY' } : null)
  const next = noted.find((n) => n.at >= asOf)
  const last = [...noted].reverse().find((n) => n.at < asOf)
  if (next) {
    // An older note does not say what stood there before: then the note before it does.
    const was = next.before === undefined ? last?.after : next.before
    return was ? { cents: was, how: 'DAY' } : now()
  }
  if (last && last.after && last.after === today.typed) return { cents: last.after, how: 'DAY' }
  if (!today.typed && delivered) return { cents: delivered, how: 'DAY' }
  return now()
}

const cents = (euro: unknown): number | null | undefined => {
  if (euro === undefined) return undefined
  if (euro === null || euro === '') return null
  const n = Number(euro)
  return Number.isFinite(n) ? Math.round(n * 100) : undefined
}
/** The three ways a cost stands in the audit log: a cell ({ field, value }), an order to a supplier ({ costCents }), a whole field ({ costPrice }). */
function noted(side: unknown): number | null | undefined {
  const o = (side ?? {}) as { field?: unknown; value?: unknown; costCents?: unknown; costPrice?: unknown }
  if (o.field === 'costPrice') return cents(o.value)
  if ('costCents' in o) return o.costCents === null ? null : cents(Number(o.costCents) / 100)
  return cents(o.costPrice)
}

/** The cost of one piece of each product at the end of a day (`asOf` = the start of the next one). A product that is not in it has none. */
export async function costsOnDay(productIds: readonly string[], asOf: Date): Promise<Map<string, PastCost>> {
  const ids = [...new Set(productIds)]
  if (!ids.length) return new Map()
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, costPrice: true, weightedAvgCostCents: true } })
  // Today is no past day: its cost is known.
  if (asOf.getTime() > Date.now()) return new Map<string, PastCost>(products.flatMap((p): Array<[string, PastCost]> => { const c = presentCostCents(p); return c ? [[p.id, { cents: c, how: 'DAY' }]] : [] }))
  const untyped = products.filter((p) => !(Number(p.costPrice ?? 0) > 0)).map((p) => p.id)
  const [notes, layers] = await Promise.all([
    prisma.$queryRaw<Array<{ productId: string; at: Date; before: unknown; after: unknown }>>(Prisma.sql`
      SELECT a."entityId" AS "productId", a."createdAt" AS at, a.before, a.after FROM "AuditLog" a
       WHERE a."entityType" = 'Product' AND a."entityId" = ANY(${ids}::text[]) AND COALESCE(a.metadata->>'layer', 'master') = 'master'
         AND (a.after->>'field' = 'costPrice' OR a.after->'costCents' IS NOT NULL OR a.after->'costPrice' IS NOT NULL)
       ORDER BY a."createdAt", a.id`),
    untyped.length ? prisma.stockCostLayer.findMany({
      where: { productId: { in: untyped }, receivedAt: { lt: asOf }, unitsReceived: { gt: 0 }, costUnsure: null, OR: [{ notes: null }, { notes: { not: { startsWith: NO_RECEIPT } } }] },
      distinct: ['productId'], orderBy: [{ productId: 'asc' }, { receivedAt: 'desc' }, { id: 'desc' }], select: { productId: true, ...LAYER_COST },
    }) : [],
  ])
  const of = new Map<string, NotedCost[]>()
  for (const n of notes) of.set(n.productId, [...(of.get(n.productId) ?? []), { at: n.at, before: noted(n.before), after: noted(n.after) }])
  const delivered = new Map<string, number>(layers.map((l): [string, number] => [l.productId, layerCents(l)]))
  return new Map<string, PastCost>(products.flatMap((p): Array<[string, PastCost]> => {
    const typed = p.costPrice === null ? null : Math.round(Number(p.costPrice) * 100) || null
    const cost = costOnDay(asOf, of.get(p.id) ?? [], { typed, present: presentCostCents(p) }, delivered.get(p.id) || null)
    return cost ? [[p.id, cost]] : []
  }))
}
