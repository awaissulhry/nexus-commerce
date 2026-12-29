/**
 * Plan › Cash flow, read: the money out and in of each week (cash-flow.service.ts makes the weeks), as it is today and, with a scenario, "If …"
 * beside it. Moved out of routes/fulfillment.routes.ts on 28 December 2026.
 *
 * "If …" is counted again from today's facts each time and kept nowhere: no suggestion, order or run is made or changed. It is the same
 * calculation with three things changed, as the planner says them:
 *   planned orders   the pieces the what-if puts on top (or takes off), its cost and its supplier (payment terms)
 *   open orders      a supplier's delay moves the day of the orders whose day lies in its window, and so their payment
 *   money in         a change of the sales changes what these SKUs bring in, on the days of its window
 */
import prisma from '../db.js'
import { loadOpenPosForCashFlow, payableAnchor, projectWeeklyCashFlow, weekStart, type CashFlowBucket, type OpenPo, type SpeculativeRec } from './cash-flow.service.js'
import { suggestionEuroCents } from './replenishment/landed-cost.js'
import { resolveAtp } from './atp.service.js'
import { sourceNow, stillToOrder } from './replenishment/plan/plan-facts.service.js'
import { windowDays, type WhatIfChange } from './replenishment/plan/what-if-change.js'
import { picksSku, planOfScenario, type ScenarioRecOutput } from './scenario-planner.service.js'

const DAY = 86_400_000
export const LEAST_WEEKS = 4, MOST_WEEKS = 26, USUAL_WEEKS = 13
export const cashFlowWeeks = (raw: unknown): number => Math.max(LEAST_WEEKS, Math.min(MOST_WEEKS, Math.floor(Number(raw)) || USUAL_WEEKS))

type Planned = SpeculativeRec & { recId: string }

export interface CashFlowIf {
  id: string
  name: string
  kind: string
  /** Planned orders with another number of pieces, cost or payment; and open orders whose day moved. */
  ordersChanged: number
  openOrdersLater: number
  /** The sales bring in another amount. */
  salesChanged: boolean
  /** SKUs whose cost with this what-if nobody knows: their payment is missing. */
  costNotKnown: number
  buckets: CashFlowBucket[]
}
export interface CashFlowAnswer {
  cashOnHandCents: number | null
  dailyRevenueCents: number
  openPoCount: number
  speculativeRecCount: number
  overdueCents: number
  buckets: CashFlowBucket[]
  /** Only when a scenario was asked for; null: it is not there any more, or it cannot be counted (`scenarioWhy`). */
  scenario?: CashFlowIf | null
  scenarioWhy?: string | null
}

/** Trailing 30 days of sales × price, a day, by SKU. */
async function revenueBySku(today: Date): Promise<Map<string, number>> {
  const sold = await prisma.dailySalesAggregate.groupBy({ by: ['sku'], where: { day: { gte: new Date(today.getTime() - 30 * DAY) } }, _sum: { unitsSold: true } })
  const skus = sold.map((r) => r.sku)
  const prices = new Map((skus.length ? await prisma.product.findMany({ where: { sku: { in: skus } }, select: { sku: true, basePrice: true } }) : []).map((p) => [p.sku, Number(p.basePrice)]))
  return new Map(sold.map((r) => [r.sku, Math.round((r._sum.unitsSold ?? 0) * (prices.get(r.sku) ?? 0) * 100)]))
}

/**
 * The newest ACTIVE suggestion of each product that needs an order and has none made from it: one whose order exists is in the open orders
 * already. Pieces that stand on a draft somebody made by hand are in the open orders too, so only the rest is planned (until 28 December 2026
 * the same need was paid twice here).
 */
async function plannedOrders(): Promise<Planned[]> {
  const stored = await prisma.replenishmentRecommendation.findMany({
    where: { status: 'ACTIVE', needsReorder: true, resultingPoId: null }, orderBy: { generatedAt: 'desc' }, distinct: ['productId'],
    select: { id: true, productId: true, sku: true, reorderQuantity: true, unitCostCents: true, unitCostCurrency: true, fxRateUsed: true, landedCostPerUnitCents: true, preferredSupplierId: true, isManufactured: true, leadTimeDays: true },
  })
  const rules = new Map((await prisma.replenishmentRule.findMany({ where: { productId: { in: stored.map((r) => r.productId) } }, select: { productId: true, preferredSupplierId: true, isManufactured: true } })).map((r) => [r.productId, r]))
  const recs = stored.map((r) => ({ ...r, ...sourceNow(r, rules.get(r.productId)) }))
  const ids = [...new Set(recs.flatMap((r) => r.preferredSupplierId ?? []))]
  const suppliers = new Map((ids.length ? await prisma.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, paymentTerms: true } }) : []).map((s) => [s.id, s]))
  const [atps, prices] = await Promise.all([
    resolveAtp({ products: recs.map((r) => ({ id: r.productId, sku: r.sku })) }),
    prisma.supplierProduct.findMany({ where: { supplierId: { in: ids }, productId: { in: recs.map((r) => r.productId) } }, select: { supplierId: true, productId: true, moq: true, casePack: true } }),
  ])
  const priceOf = new Map(prices.map((p) => [`${p.supplierId}:${p.productId}`, p]))
  return recs.map((r) => {
    const supplier = r.preferredSupplierId ? suppliers.get(r.preferredSupplierId) : null
    return {
      recId: r.id, productId: r.productId, sku: r.sku, unitsRecommended: stillToOrder({ ...r, needsReorder: true }, priceOf.get(`${r.preferredSupplierId}:${r.productId}`), atps.get(r.productId)?.openPurchaseOrders ?? []), landedCostPerUnitCentsEur: suggestionEuroCents(r) ?? 0,
      preferredSupplierId: r.preferredSupplierId, supplierName: supplier?.name ?? null, paymentTerms: supplier?.paymentTerms ?? null, isManufactured: r.isManufactured, leadTimeDays: r.leadTimeDays,
    }
  })
}

/** The planned orders of the what-if. A row of its answer has the pieces and the cost; the supplier changes only in a swap. */
function plannedIf(planned: readonly Planned[], rows: ReadonlyMap<string, ScenarioRecOutput>, change: WhatIfChange) {
  let ordersChanged = 0, costNotKnown = 0
  const orders = planned.map((p): Planned => {
    const row = rows.get(p.recId)
    if (!row) return p
    const swapped = change.kind === 'SUPPLIER_SWAP' && change.other ? { preferredSupplierId: change.other.id, supplierName: change.other.name, paymentTerms: change.other.paymentTerms, isManufactured: false } : {}
    const cents = row.scenarioCostCents != null && row.scenarioQty > 0 ? row.scenarioCostCents / row.scenarioQty : 0
    if (row.scenarioCostCents === null) costNotKnown++
    const next = { ...p, ...swapped, unitsRecommended: Math.max(0, p.unitsRecommended + row.deltaQty), landedCostPerUnitCentsEur: cents }
    if (next.unitsRecommended !== p.unitsRecommended || next.preferredSupplierId !== p.preferredSupplierId || Math.abs(cents - p.landedCostPerUnitCentsEur) > 1e-6) ordersChanged++
    return next
  })
  return { orders, ordersChanged, costNotKnown }
}

/** A late supplier: the open orders whose day lies in the window come later, and are paid later. One whose day is over, or that has no day, does not move. */
export function openOrdersIf(orders: readonly OpenPo[], change: WhatIfChange, today: string): { orders: OpenPo[]; later: number } {
  const { kind, params } = change, extra = params.extraDays ?? 0
  if (kind !== 'LEAD_TIME_DISRUPTION' || extra <= 0) return { orders: [...orders], later: 0 }
  const { first, last } = windowDays(params, today), now = Date.parse(`${today}T00:00:00Z`)
  let later = 0
  const moved = orders.map((o) => {
    const at = payableAnchor(o), inDays = Math.floor((at.getTime() - now) / DAY)
    const dated = o.openReceiptEta ?? o.supplierConfirmedDeliveryDate ?? o.expectedDeliveryDate
    if (!dated || inDays < first || inDays > last || (params.supplierId && o.supplierId !== params.supplierId)) return o
    if ((params.skuFilter?.length || params.brandFilter?.length) && !(o.skus ?? []).some((sku) => picksSku(params, sku))) return o
    later++
    return { ...o, openReceiptEta: new Date(at.getTime() + extra * DAY) }
  })
  return { orders: moved, later }
}

/** Money in of each week when the sales of some SKUs change on the days of the window. Null: nothing changes. */
export function revenueIf(bySku: ReadonlyMap<string, number>, change: WhatIfChange, today: Date): ((week: number) => number) | null {
  if (change.kind !== 'PROMOTIONAL_UPLIFT' || !change.params.upliftPct) return null
  let all = 0, theirs = 0
  for (const [sku, cents] of bySku) { all += cents / 30; if (picksSku(change.params, sku)) theirs += cents / 30 }
  if (theirs <= 0) return null
  const day = today.toISOString().slice(0, 10), { first, last } = windowDays(change.params, day), extra = (theirs * change.params.upliftPct) / 100
  const past = Math.round((today.getTime() - weekStart(today).getTime()) / DAY)
  return (week) => {
    // The days of this week that lie in the window; days of this week that are over sold what they sold.
    const from = Math.max(first, 0, week * 7 - past), to = Math.min(last, week * 7 - past + 6)
    return Math.max(0, all * 7 + extra * Math.max(0, to - from + 1))
  }
}

export async function readCashFlow(input: { weeks: number; scenarioId?: string | null; now?: Date }): Promise<CashFlowAnswer> {
  const today = new Date(input.now ?? Date.now())
  today.setUTCHours(0, 0, 0, 0)
  const [settings, bySku, openPos, planned, scenario] = await Promise.all([
    prisma.brandSettings.findFirst({ select: { cashOnHandCents: true } }), revenueBySku(today), loadOpenPosForCashFlow(prisma), plannedOrders(),
    input.scenarioId ? prisma.scenario.findUnique({ where: { id: input.scenarioId } }) : null,
  ])
  const cashOnHandCents = settings?.cashOnHandCents ?? null
  const dailyRevenueCents = Math.round([...bySku.values()].reduce((sum, cents) => sum + cents, 0) / 30)
  const base = { today, horizonWeeks: input.weeks, cashOnHandCents, dailyRevenueCents }
  const buckets = projectWeeklyCashFlow({ ...base, openPos, speculativeRecs: planned })
  const answer: CashFlowAnswer = { cashOnHandCents, dailyRevenueCents, openPoCount: openPos.length, speculativeRecCount: planned.filter((p) => p.unitsRecommended > 0).length, overdueCents: buckets[0]?.overdueCents ?? 0, buckets }
  if (!input.scenarioId) return answer
  if (!scenario) return { ...answer, scenario: null }

  // Its dates or numbers can be such that nothing can be counted (the run says "could not run"): today's plan still stands.
  const plan = await planOfScenario(scenario, input.now).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
  if (typeof plan === 'string') return { ...answer, scenario: null, scenarioWhy: plan.slice(0, 200) }
  const { output, change } = plan
  const orders = plannedIf(planned, new Map(output.recommendations.map((r) => [r.id, r])), change)
  const open = openOrdersIf(openPos, change, today.toISOString().slice(0, 10)), revenueOfWeek = revenueIf(bySku, change, today)
  return {
    ...answer,
    scenario: {
      id: scenario.id, name: scenario.name, kind: scenario.kind, ordersChanged: orders.ordersChanged, openOrdersLater: open.later, salesChanged: !!revenueOfWeek, costNotKnown: orders.costNotKnown,
      buckets: projectWeeklyCashFlow({ ...base, openPos: open.orders, speculativeRecs: orders.orders, ...(revenueOfWeek ? { revenueOfWeek } : {}) }),
    },
  }
}

/** Typed by a person, one amount for the whole business; null clears it. */
export async function saveCashOnHand(cashOnHandCents: number | null): Promise<void> {
  const existing = await prisma.brandSettings.findFirst({ select: { id: true } })
  if (existing) await prisma.brandSettings.update({ where: { id: existing.id }, data: { cashOnHandCents } })
  else await prisma.brandSettings.create({ data: { cashOnHandCents } })
}
