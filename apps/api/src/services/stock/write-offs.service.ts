/**
 * Stock › Insights › Write-offs: the pieces that were written off since a day, by the reason a person picked, and what they were worth.
 *
 *   the value   the cost that was kept with the movement when the pieces left (`cogsCents`: the cost layers, else the typed cost of that
 *               moment). A movement without one (from before it was kept, or nobody knew a cost then) counts at today's cost, and the
 *               answer says for how many pieces; with no cost today either they are counted and not valued
 *   what counts WRITE_OFF, and what a transfer lost on its way (TRANSIT_LOST). A write-off that a person took back is no write-off: with
 *               Undo in the message after the press (its note is "[UNDO]", and it puts the same shelf back to the same number), or with Undo
 *               in Settings › Change history (it names the movement)
 *
 * Reads only; the sum is made in the database, so no list is cut. The money is worked out only for a person who may see costs.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { presentCostCents } from '../numbers/products.js'
import { dayBounds } from './stock-as-of.service.js'

export interface WriteOffReason {
  /** "DAMAGE", …; "LOST" = lost between two of our warehouses; "OTHER" = the note names no reason. */
  id: string
  units: number
  /** null = no piece of it has a cost, or the person may not see costs. */
  valueCents: number | null
  /** Pieces counted at today's cost, and pieces without any cost. */
  unitsAtToday: number
  unitsWithoutCost: number
}
export interface WriteOffs { from: string; costs: boolean; units: number; valueCents: number | null; unitsAtToday: number; unitsWithoutCost: number; reasons: WriteOffReason[] }

/** The reasons of Adjust that are booked as a write-off (web `COUNT_REASONS`). */
const PICKS: ReadonlySet<string> = new Set(['DAMAGE', 'DETERIORATION', 'THEFT', 'SCRAP', 'DESTRUCTION'])

export async function readWriteOffs(query: Record<string, unknown>, opts: { costs: boolean }): Promise<WriteOffs> {
  const { start } = dayBounds(query.from, 'from')
  const rows = await prisma.$queryRaw<Array<{ pick: string; productId: string; units: number; keptUnits: number; keptCents: number }>>(Prisma.sql`
    SELECT CASE WHEN m.reason = 'TRANSIT_LOST' THEN 'LOST' ELSE COALESCE(substring(m.notes from '^\\s*\\[([A-Z_]+)\\]'), '') END AS pick, m."productId",
           SUM(-m.change)::int AS units, COALESCE(SUM(-m.change) FILTER (WHERE m."cogsCents" > 0), 0)::int AS "keptUnits", COALESCE(SUM(m."cogsCents") FILTER (WHERE m."cogsCents" > 0), 0)::float8 AS "keptCents"
      FROM "StockMovement" m
     WHERE m.reason IN ('WRITE_OFF', 'TRANSIT_LOST') AND m.change < 0 AND m."createdAt" >= ${start}
       AND NOT EXISTS (SELECT 1 FROM "StockMovement" u WHERE u."referenceType" = 'Undo' AND u."referenceId" = m.id)
       AND NOT EXISTS (
         SELECT 1 FROM "StockMovement" u
          WHERE u."productId" = m."productId" AND u."locationId" = m."locationId" AND u.notes LIKE '[UNDO]%' AND u.change = -m.change
            AND u."quantityBefore" = m."balanceAfter" AND u."createdAt" > m."createdAt" AND u."createdAt" < m."createdAt" + interval '1 hour')
     GROUP BY 1, 2`)
  const missing = opts.costs ? [...new Set(rows.filter((r) => r.units > r.keptUnits).map((r) => r.productId))] : []
  const today = new Map(missing.length
    ? (await prisma.product.findMany({ where: { id: { in: missing } }, select: { id: true, costPrice: true, weightedAvgCostCents: true } })).map((p) => [p.id, presentCostCents(p)] as const)
    : [])
  const by = new Map<string, WriteOffReason>()
  for (const r of rows) {
    const id = r.pick === 'LOST' || PICKS.has(r.pick) ? r.pick : 'OTHER'
    const one = by.get(id) ?? { id, units: 0, valueCents: null, unitsAtToday: 0, unitsWithoutCost: 0 }
    one.units += r.units
    if (opts.costs) {
      const rest = r.units - r.keptUnits
      const cost = rest ? today.get(r.productId) ?? null : null
      if (r.keptUnits) one.valueCents = (one.valueCents ?? 0) + r.keptCents
      if (cost) { one.valueCents = (one.valueCents ?? 0) + rest * cost; one.unitsAtToday += rest } else one.unitsWithoutCost += rest
    }
    by.set(id, one)
  }
  const reasons = [...by.values()].sort((a, b) => b.units - a.units || a.id.localeCompare(b.id))
  const sum = (pick: (r: WriteOffReason) => number) => reasons.reduce((total, r) => total + pick(r), 0)
  const valued = reasons.filter((r) => r.valueCents !== null)
  return {
    from: String(query.from), costs: opts.costs, units: sum((r) => r.units), valueCents: valued.length ? valued.reduce((total, r) => total + r.valueCents!, 0) : null,
    unitsAtToday: sum((r) => r.unitsAtToday), unitsWithoutCost: sum((r) => r.unitsWithoutCost), reasons,
  }
}
