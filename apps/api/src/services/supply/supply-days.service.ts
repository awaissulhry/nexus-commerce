/**
 * The supply story's chart: how many pieces of one SKU lay in our own warehouses and at Amazon at the END of each day, from the
 * StockMovement ledger (GET /api/fulfillment/supply/:productId/days?range=30|90|365). Read only.
 *
 * As stock/stock-as-of.service.ts, backwards from today: on hand at the end of day D = the level's quantity − Σ change after D.
 *
 * A DAY THAT IS NOT KNOWN IS null, never 0:
 *   - before the first movement of a level that already held pieces then (or whose first movement does not say): nobody knows
 *     since when they lay there;
 *   - before the first movement of a side at all: Nexus did not count this SKU there yet;
 *   - a level that holds pieces and has no movement: only its number of today is known;
 *   - a day the ledger works out below 0 (a write that no movement tells of).
 * `sure: false` = the ledger does not explain a level's number of today, so older days are the best guess.
 *
 * Own = WAREHOUSE locations, active or not (pieces may have lain there); Amazon = AMAZON_FBA, whose number only Amazon's own
 * inventory read writes. The day is the business's.
 */
import prisma from '../../db.js'
import { zonedMidnight } from '../dashboard/zoned-time.js'
import { businessPlace, dayAndHour } from '../numbers/period.js'
import { STORY_RANGES } from './supply-story.service.js'
import { SupplyStatusError } from './supply-status.service.js'

export interface SupplyDay { day: string; own: number | null; amazon: number | null }
export interface SupplyDays { productId: string; rangeDays: number; days: SupplyDay[]; sure: boolean }

/** One level: its number now, and its movements in the range with the first one ever. */
export interface LevelHistory {
  side: 'own' | 'amazon'
  quantity: number
  /** The day of its first movement, and how much lay there just before it (null = not written down). No movement at all: null. */
  first: { day: string; before: number | null } | null
  /** Σ change per day, for the days of the range (and after). */
  changes: ReadonlyMap<string, number>
  /** Σ change of all its movements. */
  booked: number
}

/** The days of the chart from the levels. `days` = the calendar days, oldest first, the last is today. Pure. */
export function daysOf(days: readonly string[], levels: readonly LevelHistory[]): { days: SupplyDay[]; sure: boolean } {
  const out = new Map(days.map((d) => [d, { day: d, own: null, amazon: null } as SupplyDay]))
  const today = days[days.length - 1]!
  for (const side of ['own', 'amazon'] as const) {
    // A level that holds nothing and never moved says nothing.
    const mine = levels.filter((l) => l.side === side && (l.first || l.quantity !== 0))
    if (!mine.length) continue
    const starts = mine.map((l) => l.first?.day ?? today).sort()
    // From this day on every level's number is known: an earlier day misses pieces that already lay somewhere.
    const knownFrom = mine.reduce((day, l) => (l.first && l.first.before === 0 ? day : [day, l.first?.day ?? today].sort()[1]!), starts[0]!)
    const now = mine.map((l) => l.quantity)
    for (let i = days.length - 1; i >= 0; i--) {
      const day = days[i]!
      const sum = now.reduce((n, q) => n + q, 0)
      if (day >= knownFrom && now.every((q) => q >= 0)) out.get(day)![side] = sum
      mine.forEach((l, k) => { now[k]! -= l.changes.get(day) ?? 0 })
    }
  }
  const sure = levels.every((l) => (l.first ? l.booked + (l.first.before ?? 0) === l.quantity : l.quantity === 0))
  return { days: days.map((d) => out.get(d)!), sure }
}

export async function readSupplyDays(productId: string, range: unknown, now = new Date()): Promise<SupplyDays> {
  const rangeDays = range == null || range === '' ? 90 : Number(range)
  if (!(STORY_RANGES as readonly number[]).includes(rangeDays)) throw new SupplyStatusError('BAD_QUERY', `range must be ${STORY_RANGES.join(', ')} days`, 400)
  const [product, { timeZone }, locations] = await Promise.all([
    prisma.product.findFirst({ where: { id: productId }, select: { id: true } }),
    businessPlace(),
    prisma.stockLocation.findMany({ where: { type: { in: ['WAREHOUSE', 'AMAZON_FBA'] } }, select: { id: true, type: true, warehouseId: true } }),
  ])
  if (!product) throw new SupplyStatusError('NOT_FOUND', 'No such SKU in this business', 404)
  const today = dayAndHour(now, timeZone).day
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  const days = Array.from({ length: rangeDays }, (_, i) => new Date(Date.UTC(y, m - 1, d - (rangeDays - 1 - i))).toISOString().slice(0, 10))
  const start = zonedMidnight(y, m - 1, d - (rangeDays - 1), timeZone)

  const sideOf = new Map(locations.map((l) => [l.id, l.type === 'AMAZON_FBA' ? 'amazon' as const : 'own' as const]))
  // Movements from before May 2026 can name the warehouse only.
  const byWarehouse = new Map(locations.filter((l) => l.warehouseId).map((l) => [l.warehouseId!, l.id]))
  const here = { productId, OR: [{ locationId: { in: [...sideOf.keys()] } }, { locationId: null, warehouseId: { in: [...byWarehouse.keys()] } }] }
  const [levels, recent, sums] = await Promise.all([
    prisma.stockLevel.findMany({ where: { productId, locationId: { in: [...sideOf.keys()] } }, select: { locationId: true, variationId: true, quantity: true } }),
    prisma.stockMovement.findMany({ where: { ...here, createdAt: { gte: start }, change: { not: 0 } }, select: { locationId: true, warehouseId: true, variationId: true, change: true, createdAt: true } }),
    prisma.stockMovement.groupBy({ by: ['locationId', 'warehouseId', 'variationId'], where: here, _sum: { change: true }, _min: { createdAt: true } }),
  ])
  type Acc = LevelHistory & { changes: Map<string, number>; firstAt: Date | null }
  const all = new Map<string, Acc>()
  const of = (r: { locationId: string | null; warehouseId?: string | null; variationId: string | null }): Acc => {
    const at = r.locationId ?? byWarehouse.get(r.warehouseId ?? '')!
    const key = `${at}|${r.variationId ?? ''}`
    let a = all.get(key)
    if (!a) { a = { side: sideOf.get(at)!, quantity: 0, first: null, changes: new Map(), booked: 0, firstAt: null }; all.set(key, a) }
    return a
  }
  for (const l of levels) of(l).quantity += l.quantity
  for (const s of sums) {
    const a = of(s)
    a.booked += s._sum.change ?? 0
    if (s._min.createdAt && (!a.firstAt || s._min.createdAt < a.firstAt)) a.firstAt = s._min.createdAt
  }
  for (const r of recent) { const a = of(r), day = dayAndHour(r.createdAt, timeZone).day; a.changes.set(day, (a.changes.get(day) ?? 0) + r.change) }
  // What lay there just before the first movement: written on that movement.
  const firsts = [...all.values()].map((a) => a.firstAt).filter((x): x is Date => !!x)
  if (firsts.length) {
    for (const r of await prisma.stockMovement.findMany({ where: { ...here, createdAt: { in: firsts } }, select: { locationId: true, warehouseId: true, variationId: true, createdAt: true, quantityBefore: true } })) {
      const a = of(r)
      if (a.firstAt?.getTime() !== r.createdAt.getTime()) continue
      const before = a.first ? (a.first.before == null || r.quantityBefore == null ? null : Math.min(a.first.before, r.quantityBefore)) : r.quantityBefore
      a.first = { day: dayAndHour(r.createdAt, timeZone).day, before }
    }
  }
  return { productId, rangeDays, ...daysOf(days, [...all.values()]) }
}
