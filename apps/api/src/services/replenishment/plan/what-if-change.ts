/**
 * Replenishment › Plan — what a what-if changes, as the plan of the days and months needs it. PURE.
 *
 *   Demand change    the sales of its SKUs × (1 + percent) on the days of its window
 *   Supplier delay   an order made on a day of the window comes later by the extra days, and so does an open order of this supplier whose
 *                    day lies in the window
 *   Supplier swap    the orders go to the other supplier: their price, their days, their payment terms
 *
 * Which SKUs and which window: the same words as the planner (scenario-planner.service.ts), so the two never disagree.
 */
import { matchesSku, scenarioWindow, type ScenarioKind, type ScenarioParams } from '../../scenario-planner.service.js'
import type { Arrival, OtherSupplier, PlanSku } from './plan-facts.service.js'

export interface WhatIfChange { kind: ScenarioKind; params: ScenarioParams; other: OtherSupplier | null }

const DAY = 86_400_000
/** First and last day of the window as days from today, both in. No dates: from today on, without an end. */
export function windowDays(params: ScenarioParams, today: string): { first: number; last: number } {
  const window = scenarioWindow(params), now = Date.parse(`${today}T00:00:00Z`) / DAY
  return { first: Math.max(0, (window?.from ?? now) - now), last: window?.to == null ? Infinity : window.to - now }
}

/** What an order is made on. */
export interface OrderTerms {
  /** Days from the order to its goods. */
  lead: number
  /** How many of them the goods are being made; null: only the whole time is known. */
  makingDays: number | null
  unitCents: number | null
  supplier: { id: string | null; name: string | null; country: string | null; paymentTerms: string | null }
}
export interface SkuChange {
  /** Times the sales of a day (0 = today). */
  sales: (day: number) => number
  arrivals: Arrival[]
  order: (day: number) => OrderTerms
  /** The order the planner speaks of (the one of today): it changes whenever the window reaches the days it must last for. */
  next: OrderTerms
}
const termsOf = (s: PlanSku): OrderTerms => ({ lead: s.leadTimeDays, makingDays: s.makingDays, unitCents: s.unitCents, supplier: { id: s.supplierId, name: s.supplierName, country: s.supplierCountry, paymentTerms: s.paymentTerms } })
/** The SKU as it is: nothing changes. */
export const asItIs = (s: PlanSku): SkuChange => { const terms = termsOf(s); return { sales: () => 1, arrivals: s.arrivals, order: () => terms, next: terms } }

/** Does the what-if speak of this SKU at all? */
export const concerns = (s: Pick<PlanSku, 'sku' | 'supplierId'>, c: WhatIfChange): boolean =>
  matchesSku(s.sku, c.params.skuFilter) && !(c.kind === 'LEAD_TIME_DISRUPTION' && c.params.supplierId && c.params.supplierId !== s.supplierId)

/** `inRun`: the planner has this SKU in its answer. */
export function changed(s: PlanSku, c: WhatIfChange | null, today: string, inRun: boolean): SkuChange {
  const base = asItIs(s)
  if (!c || !concerns(s, c)) return base
  const { first, last } = windowDays(c.params, today), inside = (day: number) => day >= first && day <= last
  if (c.kind === 'PROMOTIONAL_UPLIFT') {
    const times = Math.max(0, 1 + (c.params.upliftPct ?? 0) / 100)
    return { ...base, sales: (day) => (inside(day) ? times : 1) }
  }
  let other: OrderTerms, arrivals = s.arrivals
  if (c.kind === 'LEAD_TIME_DISRUPTION') {
    const extra = Math.max(0, c.params.extraDays ?? 0), theirs = (a: Arrival) => a.movable && (!c.params.supplierId || (a.supplierId ?? s.supplierId) === c.params.supplierId)
    other = { ...base.next, lead: s.leadTimeDays + extra }
    arrivals = s.arrivals.map((a) => (theirs(a) && inside(a.inDays) ? { ...a, inDays: a.inDays + extra } : a))
  } else {
    if (!c.other) return base
    // Without a price of that supplier the cost is not known, as the planner says.
    const own = c.other.of.get(s.productId)
    other = { lead: own?.leadTimeDays ?? c.other.leadTimeDays, makingDays: own?.makingDays ?? null, unitCents: own?.unitCents ?? null, supplier: { id: c.other.id, name: c.other.name, country: c.other.country, paymentTerms: c.other.paymentTerms } }
  }
  return { ...base, arrivals, order: (day) => (inside(day) ? other : base.next), next: inRun ? other : base.next }
}
