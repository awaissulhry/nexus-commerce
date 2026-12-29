/**
 * What-if › Week by week: the stock and the money of each week, today's plan beside the what-if. PURE.
 *
 * It walks the days of the SKUs in the run: what is here, what comes (open orders, deliveries), what sells (demand-curve.ts), and the ONE order
 * the run speaks of, with the pieces and the cost of its own row. So the pieces and the money of all weeks and "later" are exactly the totals
 * of the run (scenario-weeks.vitest.test.ts). Its goods come after the lead time; it is paid as Cash flow pays a planned order.
 */
import { plannedPayable } from '../../cash-flow.service.js'
import type { ScenarioRecOutput } from '../../scenario-planner.service.js'
import { demandCurve, mondayOf } from './demand-curve.js'
import type { PlanFacts, PlanSku } from './plan-facts.service.js'
import { asItIs, changed, type SkuChange, type WhatIfChange } from './what-if-change.js'

export interface WeekSide {
  /** Pieces here when the week ends. */
  stock: number
  /** Pieces of the order of this run that come in the week; and of the orders that are open already. */
  newOrder: number
  openOrders: number
  /** SKUs that have nothing to sell on a day of this week. */
  soldOut: number
}
/** The two costs keep the names of the rows of a run: a person who may not see costs gets neither. */
export interface ScenarioWeek { weekStart: string; base: WeekSide; scenario: WeekSide; baselineCostCents: number; scenarioCostCents: number }
export interface ScenarioWeeks {
  weeks: ScenarioWeek[]
  /** What comes, and is paid, after the last week. */
  later: { base: number; scenario: number; baselineCostCents: number; scenarioCostCents: number }
  skus: number
  /** How the sales ahead were made. */
  made: { forecastUntil: string | null; trend: { factor: number; known: boolean }; noYear: number }
}

export const LEAST_WEEKS = 4, MOST_WEEKS = 26
/** As many weeks as the scenario looks ahead, at most the 26 of Cash flow. */
export const weeksOf = (horizonDays: number): number => Math.min(MOST_WEEKS, Math.max(LEAST_WEEKS, Math.ceil(horizonDays / 7)))

const DAY = 86_400_000
const nothing = (): WeekSide => ({ stock: 0, newOrder: 0, openOrders: 0, soldOut: 0 })

export function scenarioWeeks(input: { rows: readonly ScenarioRecOutput[]; facts: PlanFacts; change: WhatIfChange; weeks: number }): ScenarioWeeks {
  const { facts, change } = input, monday = Date.parse(`${mondayOf(facts.today)}T00:00:00Z`), before = Math.round((Date.parse(`${facts.today}T00:00:00Z`) - monday) / DAY)
  const days = input.weeks * 7 - before, weekOf = (day: number) => Math.floor((before + day) / 7)
  const weeks = Array.from({ length: input.weeks }, (_, i): ScenarioWeek => ({ weekStart: new Date(monday + i * 7 * DAY).toISOString().slice(0, 10), base: nothing(), scenario: nothing(), baselineCostCents: 0, scenarioCostCents: 0 }))
  const later = { base: 0, scenario: 0, baselineCostCents: 0, scenarioCostCents: 0 }
  const skuOf = new Map(facts.skus.map((s) => [s.recId, s]))
  let noYear = 0

  for (const row of input.rows) {
    const sku = skuOf.get(row.id)
    if (sku) {
      const curve = demandCurve(sku.demand, days)
      if (curve.noYear && sku.velocity > 0) noYear++
      walk('base', sku, asItIs(sku), row.baselineQty)
      walk('scenario', sku, changed(sku, change, facts.today, true), row.scenarioQty)

      function walk(side: 'base' | 'scenario', s: PlanSku, c: SkuChange, ordered: number) {
        const comes = new Float64Array(days)
        const arrives = (inDays: number, units: number, as: 'newOrder' | 'openOrders') => {
          if (inDays >= days) { if (as === 'newOrder') later[side] += units; return }
          comes[inDays] += units
          weeks[weekOf(inDays)][side][as] += units
        }
        for (const a of c.arrivals) arrives(a.inDays, a.units, 'openOrders')
        arrives(c.next.lead, ordered, 'newOrder')
        let here = s.onHand, lastEmpty = -1
        for (let day = 0; day < days; day++) {
          const wanted = curve.units[day] * c.sales(day), week = weekOf(day)
          here += comes[day]
          if (wanted > here + 1e-9 && lastEmpty !== week) { weeks[week][side].soldOut++; lastEmpty = week }
          here = Math.max(0, here - wanted)
          if ((before + day) % 7 === 6) weeks[week][side].stock += here
        }
      }
    } else {
      // The suggestion went away while the run counted: its pieces still belong to the totals, nobody knows their day.
      later.base += row.baselineQty; later.scenario += row.scenarioQty
    }
    // Both sums hold the same SKUs, as the totals of a run do: one that is known on one side only would look like a saving.
    if (row.baselineCostCents === null || row.scenarioCostCents === null) continue
    for (const [side, cents, terms] of [['baselineCostCents', row.baselineCostCents, sku && asItIs(sku).next], ['scenarioCostCents', row.scenarioCostCents, sku && changed(sku, change, facts.today, true).next]] as const) {
      const paid = sku && terms ? plannedPayable({ today: new Date(`${facts.today}T00:00:00Z`), paymentTerms: terms.supplier.paymentTerms, isManufactured: sku.isManufactured && terms.supplier.id === sku.supplierId }) : null
      const at = paid ? weekOf(Math.round((paid.getTime() - Date.parse(`${facts.today}T00:00:00Z`)) / DAY)) : Infinity
      if (at < weeks.length) weeks[at][side] += cents; else later[side] += cents
    }
  }
  for (const w of weeks) for (const side of [w.base, w.scenario]) side.stock = Math.round(side.stock)
  return { weeks, later, skus: input.rows.length, made: { forecastUntil: facts.forecastUntil, trend: facts.trend, noYear } }
}
