/**
 * Replenishment › Plan — the 12-month buy plan: what must be ordered in each month, and whether that can work. PURE.
 *
 * Each SKU walks 12 months, day by day: what is here, what comes, what sells (demand-curve.ts). Today's order is the one of the stored suggestion.
 * After it the reorder rule decides, as every night: when "here + on its way" is not more than the sales of the lead time + the safety stock (or
 * the level a person set), an order is made: the usual size (or the person's own), at least up to that point, then the supplier's minimum and boxes.
 *
 * A month is the month the orders are MADE in. It is "At risk" when
 *   LEAD_TIME   a SKU of its orders is sold out before the goods can come
 *   CLOSED      the factory is closed for long while the goods are made (public-days.ts knows the feast; other holidays nobody typed)
 *   BUDGET      ordered + on drafts + planned is more than the budget of the month (year-plan.service.ts adds it)
 */
import { factoriesClosed } from '../../calendar/public-days.js'
import { addDays, addMonths, daysBetween } from '../../numbers/period.js'
import { applyMoqAndCasePack } from '../../replenishment-math.service.js'
import type { ScenarioRecOutput } from '../../scenario-planner.service.js'
import { demandCurve, type DemandFrom } from './demand-curve.js'
import type { PlanFacts, PlanSku } from './plan-facts.service.js'
import { asItIs, changed, type OrderTerms, type SkuChange, type WhatIfChange } from './what-if-change.js'

export const PLAN_MONTHS = 12
export type LineRisk = 'LEAD_TIME' | 'CLOSED'

export interface PlanLine {
  productId: string
  sku: string
  supplierName: string | null
  units: number
  /** The first order of this SKU in the month, and the day its goods come. */
  orderOn: string
  comesOn: string
  /** Null: nobody knows the cost. */
  unitCostCents: number | null
  totalCostCents: number | null
  risks: LineRisk[]
  /** Days without a piece to sell before the goods come. */
  daysOut: number
  /** The long holiday of the factory while the goods are made. */
  closed: ClosedDays | null
}
export interface ClosedDays { feast: string; from: string; until: string }
export interface PlanMonth {
  /** "2027-03". */
  month: string
  /** Where the sales of this month come from, in percent of its days × SKUs that sell: forecast, last year, today's speed. */
  made: Record<DemandFrom, number>
  lines: PlanLine[]
}
export interface YearPlan { months: PlanMonth[]; noYear: number; skus: number }

const monthOf = (day: string) => day.slice(0, 7)
/** The days a factory is closed that a time of making touches; null: none that anybody knows. */
export function closedWhile(terms: OrderTerms, orderOn: string): ClosedDays | null {
  const until = addDays(orderOn, Math.max(1, terms.makingDays ?? terms.lead) - 1)
  for (let y = Number(orderOn.slice(0, 4)); y <= Number(until.slice(0, 4)); y++) {
    const closed = factoriesClosed(terms.supplier.country, y)
    if (closed && closed.from <= until && addDays(closed.from, closed.days - 1) >= orderOn) return { feast: closed.feast, from: closed.from, until: addDays(closed.from, closed.days - 1) }
  }
  return null
}

interface Made { day: number; units: number; terms: OrderTerms; daysOut: number }
/** All orders of one SKU in the days ahead. `today`: what the stored suggestion (or the what-if) orders today. */
export function ordersAhead(s: PlanSku, c: SkuChange, wants: Float64Array, days: number, today: number): Made[] {
  const comes = new Float64Array(days), orders: Made[] = []
  let onWay = 0, here = s.onHand
  // The sales of the next n days are asked for each day: sums from the start answer it at once.
  const sum = new Float64Array(wants.length + 1)
  for (let i = 0; i < wants.length; i++) sum[i + 1] = sum[i] + wants[i] * c.sales(i)
  const sells = (from: number, n: number) => sum[Math.min(wants.length, from + n)] - sum[Math.min(wants.length, from)]
  for (const a of c.arrivals) { onWay += a.units; if (a.inDays < days) comes[a.inDays] += a.units }
  let waiting: Made[] = []
  const order = (day: number, units: number, terms: OrderTerms) => {
    const made: Made = { day, units, terms, daysOut: 0 }
    orders.push(made); waiting.push(made); onWay += units
    if (day + terms.lead < days) comes[day + terms.lead] += units
  }
  if (today > 0) order(0, today, c.next)
  for (let day = 0; day < days; day++) {
    if (comes[day] > 0) { here += comes[day]; onWay -= comes[day]; waiting = waiting.filter((w) => w.day + w.terms.lead > day) }
    const wanted = wants[day] * c.sales(day)
    // Sold out while an order of this plan is on its way: that order was made too late.
    if (wanted > here + 1e-9 && waiting.length) waiting[0].daysOut++
    here = Math.max(0, here - wanted)
    // Today is the word of the stored suggestion; from tomorrow on the rule.
    if (day === 0 || day < s.waitDays) continue
    const terms = c.order(day), soon = sells(day + 1, terms.lead), point = s.own.level ?? Math.ceil(soon + s.safetyUnits), have = here + onWay
    // A SKU that sells nothing now and nothing in the time an order takes: no order, as the suggestions do (speed 0).
    if (have > point || (soon <= 0 && s.velocity <= 0)) continue
    // Out of its season the usual size says nothing: then what the lead time and a month after it still need.
    const usual = s.own.quantity ?? (s.velocity > 0 ? s.usualUnits : Math.max(1, Math.ceil(sells(day + 1, terms.lead + 30) - have)))
    const units = applyMoqAndCasePack({ recommendedQty: Math.max(usual, Math.ceil(point - have)), moq: s.moq, casePack: s.casePack }).qty
    if (units > 0) order(day, units, terms)
  }
  return orders
}

/** `rows`: the answer of the planner, when a what-if is asked for. */
export function yearPlan(facts: PlanFacts, whatIf: { change: WhatIfChange; rows: readonly ScenarioRecOutput[] } | null = null): YearPlan {
  const first = `${monthOf(facts.today)}-01`, monthNames = Array.from({ length: PLAN_MONTHS }, (_, i) => monthOf(addMonths(first, i)))
  const days = daysBetween(facts.today, addMonths(first, PLAN_MONTHS)), indexOf = new Map(monthNames.map((m, i) => [m, i]))
  const dayNames = Array.from({ length: days }, (_, i) => addDays(facts.today, i)), monthAt = dayNames.map((d) => indexOf.get(monthOf(d))!)
  const months = monthNames.map((month) => ({ month, made: { forecast: 0, 'last-year': 0, today: 0 }, lines: new Map<string, PlanLine>() }))
  const rows = new Map(whatIf?.rows.map((r) => [r.id, r]) ?? [])
  let noYear = 0, skus = 0
  for (const s of facts.skus) {
    const row = rows.get(s.recId), c = whatIf ? changed(s, whatIf.change, facts.today, !!row) : asItIs(s)
    const longest = Math.max(s.leadTimeDays, c.next.lead, c.order(days).lead) + (whatIf?.change.params.extraDays ?? 0), curve = demandCurve(s.demand, days + longest + 1)
    if (s.velocity <= 0 && s.orderNow <= 0 && !curve.units.some((u) => u > 0)) continue
    skus++
    if (curve.noYear && s.velocity > 0) noYear++
    for (let i = 0; i < days; i += 7) months[monthAt[i]].made[curve.from[i]]++
    // What the what-if puts on top of (or takes off) the pieces of the suggestion counts on top of what the drafts left to order.
    const today = Math.max(0, s.orderNow + (row ? row.deltaQty : 0))
    for (const made of ordersAhead(s, c, curve.units, days, today)) {
      const month = months[monthAt[made.day]], orderOn = dayNames[made.day], own = month.lines.get(s.productId)
      const closed = s.isManufactured ? null : closedWhile(made.terms, orderOn)
      const risks: LineRisk[] = [...(made.daysOut > 0 ? ['LEAD_TIME' as const] : []), ...(closed ? ['CLOSED' as const] : [])]
      const cents = made.terms.unitCents === null ? null : made.terms.unitCents * made.units
      if (own) {
        own.units += made.units; own.daysOut += made.daysOut; own.closed ??= closed
        own.totalCostCents = own.totalCostCents === null || cents === null ? null : own.totalCostCents + cents
        for (const r of risks) if (!own.risks.includes(r)) own.risks.push(r)
      } else month.lines.set(s.productId, { productId: s.productId, sku: s.sku, supplierName: s.isManufactured ? null : made.terms.supplier.name, units: made.units, orderOn, comesOn: addDays(orderOn, made.terms.lead), unitCostCents: made.terms.unitCents, totalCostCents: cents, risks, daysOut: made.daysOut, closed })
    }
  }
  return {
    noYear, skus,
    months: months.map(({ month, made, lines }) => {
      const all = made.forecast + made['last-year'] + made.today || 1
      return {
        month, made: { forecast: Math.round((made.forecast / all) * 100), 'last-year': Math.round((made['last-year'] / all) * 100), today: Math.round((made.today / all) * 100) },
        // What can go wrong first, then the most money, then the most pieces.
        lines: [...lines.values()].sort((a, b) => b.risks.length - a.risks.length || (b.totalCostCents ?? 0) - (a.totalCostCents ?? 0) || b.units - a.units || a.sku.localeCompare(b.sku)),
      }
    }),
  }
}
