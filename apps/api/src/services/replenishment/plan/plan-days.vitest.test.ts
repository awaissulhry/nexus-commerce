/**
 * Replenishment › Plan, the pure parts: the sales ahead, the weeks of a what-if and the 12-month plan, with invented goods.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../db.js', () => ({ default: {} }))

import { planScenario, type BaselineRec, type ScenarioKind, type ScenarioParams } from '../../scenario-planner.service.js'
import { demandCurve, skuTrend, trendOf, type DemandFacts } from './demand-curve.js'
import type { OtherSupplier, PlanFacts, PlanSku } from './plan-facts.service.js'
import { scenarioWeeks, weeksOf } from './scenario-weeks.js'
import { windowDays, type WhatIfChange } from './what-if-change.js'
import { closedWhile, ordersAhead, yearPlan } from './year-plan.js'

const TODAY = '2026-12-30' // a Wednesday
const now = new Date(`${TODAY}T00:00:00Z`)
const demand = (over: Partial<DemandFacts> = {}): DemandFacts => ({ today: TODAY, forecast: new Map(), forecastUntil: null, months: new Map(), firstSoldOn: null, velocity: 2, trend: { factor: 1, known: false }, ...over })
const sku = (over: Partial<PlanSku> = {}): PlanSku => {
  const name = over.sku ?? 'JKT-1'
  return {
    recId: `rec-${name}`, productId: `p-${name}`, sku: name, velocity: 2, leadTimeDays: 14, makingDays: null, safetyUnits: 14, orderNow: 50, own: { quantity: null, level: null }, usualUnits: 50, moq: 1, casePack: null, waitDays: 0,
    onHand: 40, arrivals: [], unitCents: 1000, supplierId: 'sup-a', supplierName: 'Supplier A', supplierCountry: 'IT', paymentTerms: 'Net 30', isManufactured: false, demand: demand({ velocity: over.velocity ?? 2 }), ...over,
  }
}
const facts = (...skus: PlanSku[]): PlanFacts => ({ today: TODAY, timeZone: 'Europe/Rome', trend: { factor: 1, known: false }, forecastUntil: null, skus })
const recOf = (s: PlanSku): BaselineRec => ({ id: s.recId, sku: s.sku, productId: s.productId, reorderQuantity: s.orderNow, reorderPoint: 42, velocity: s.velocity, leadTimeDays: s.leadTimeDays, safetyDays: 7, unitCostCents: s.unitCents, landedCostPerUnitCents: null, preferredSupplierId: s.supplierId, daysOfStockLeft: 20, effectiveStock: s.onHand })
const other: OtherSupplier = { id: 'sup-b', name: 'Supplier B', country: 'DE', paymentTerms: 'Net 60', leadTimeDays: 30, of: new Map([['p-JKT-1', { unitCents: 900, leadTimeDays: 21, makingDays: null }]]) }

function run(kind: ScenarioKind, params: ScenarioParams, skus: PlanSku[], weeks = 13) {
  const change: WhatIfChange = { kind, params, other: kind === 'SUPPLIER_SWAP' ? other : null }
  const output = planScenario({ kind, params, baseline: skus.map(recOf), targetSupplierCostBySku: new Map(skus.flatMap((s) => { const own = other.of.get(s.productId); return own ? [[s.sku, own.unitCents!] as const] : [] })), today: now })
  return { output, change, byWeek: scenarioWeeks({ rows: output.recommendations, facts: facts(...skus), change, weeks }) }
}

describe('the sales ahead', () => {
  const year = demand({ firstSoldOn: '2025-01-10', forecastUntil: '2027-01-10', forecast: new Map([['2026-12-28', 3], ['2027-01-04', 4]]), months: new Map([['2026-01', 62], ['2026-02', 28]]), trend: { factor: 1.5, known: true } })
  it('the forecast as far as it goes, then the same month a year before × the trend', () => {
    const c = demandCurve(year, 45)
    expect([c.units[0], c.units[4], c.units[5], c.units[11]]).toEqual([3, 3, 4, 4])
    expect(c.from.slice(10, 13)).toEqual(['forecast', 'forecast', 'last-year'])
    // January sold 62 in 31 days: 2 a day, × 1.5. February 28 in 28 days.
    expect([c.units[12], c.units[32], c.units[33]]).toEqual([3, 3, 1.5])
    expect(c.noYear).toBe(false)
  })
  it('🔴 a SKU that was not sold a year before keeps its speed of today, and says that there is no year of sales', () => {
    const c = demandCurve({ ...year, firstSoldOn: '2026-01-15' }, 45)
    expect([c.units[12], c.from[12], c.noYear]).toEqual([2, 'today', true])
    // From 1 February on it was sold a year before.
    expect([c.units[33], c.from[33]]).toEqual([1.5, 'last-year'])
  })
  it('the trend: of the SKU when it sold enough, else of the shop, between a half and the double; nothing before = 1, and not known', () => {
    const shop = trendOf(110, 100)
    expect(shop).toEqual({ factor: 1.1, known: true })
    expect([skuTrend(60, 30, shop).factor, skuTrend(60, 29, shop).factor, trendOf(900, 100).factor, trendOf(1, 100).factor]).toEqual([2, 1.1, 2, 0.5])
    expect(trendOf(500, 0)).toEqual({ factor: 1, known: false })
  })
})

describe('What-if › Week by week', () => {
  const goods = [sku(), sku({ sku: 'JKT-2', orderNow: 30, unitCents: null }), sku({ sku: 'JKT-3', paymentTerms: '90 days', orderNow: 7, leadTimeDays: 120, unitCents: 333 }), sku({ sku: 'GLV-1', isManufactured: true, supplierId: null, paymentTerms: null, unitCents: 250 })]
  const cases: Array<[ScenarioKind, ScenarioParams]> = [
    ['PROMOTIONAL_UPLIFT', { upliftPct: 150 }], ['PROMOTIONAL_UPLIFT', { upliftPct: 80, skuFilter: ['JKT-*'], fromDate: '2027-01-02', toDate: '2027-01-20' }],
    ['LEAD_TIME_DISRUPTION', { extraDays: 60 }], ['LEAD_TIME_DISRUPTION', { extraDays: 20, supplierId: 'sup-a' }], ['SUPPLIER_SWAP', { targetSupplierId: 'sup-b' }],
  ]
  it.each(cases)('🔴 %s: the pieces and the money of all weeks are exactly the totals of the run', (kind, params) => {
    for (const weeks of [4, 13, 26]) {
      const { output, byWeek } = run(kind, params, goods, weeks)
      expect(output.recommendations.length).toBeGreaterThan(0)
      const pieces = (side: 'base' | 'scenario') => byWeek.weeks.reduce((n, w) => n + w[side].newOrder, byWeek.later[side])
      const money = (side: 'baselineCostCents' | 'scenarioCostCents') => byWeek.weeks.reduce((n, w) => n + w[side], byWeek.later[side])
      expect(pieces('base')).toBe(output.recommendations.reduce((n, r) => n + r.baselineQty, 0))
      expect(pieces('scenario') - pieces('base')).toBe(output.summary.totalUnitsDelta)
      expect(money('scenarioCostCents') - money('baselineCostCents')).toBe(output.summary.totalCostDeltaCents)
    }
  })
  it('the money is paid as Cash flow pays a planned order: the terms of the supplier from today, goods made in house at once', () => {
    const { byWeek } = run('PROMOTIONAL_UPLIFT', { upliftPct: 0 }, [sku(), sku({ sku: 'GLV-1', isManufactured: true, unitCents: 250 })])
    // 30 December + 30 days = 29 January, in the week of 25 January.
    expect(byWeek.weeks.filter((w) => w.baselineCostCents).map((w) => [w.weekStart, w.baselineCostCents])).toEqual([['2026-12-28', 12_500], ['2027-01-25', 50_000]])
  })
  it('more sales empty the shelf sooner; a late supplier brings the goods later, also those of an open order', () => {
    const more = run('PROMOTIONAL_UPLIFT', { upliftPct: 100 }, [sku({ orderNow: 20, leadTimeDays: 21 })]).byWeek.weeks
    // 40 here and 2 a day: 5 days of this week leave 30. With the double: 20.
    expect([more[0].base.stock, more[0].scenario.stock]).toEqual([30, 20])
    expect(more[2].base.soldOut).toBe(0)
    expect(more[1].scenario.soldOut).toBe(1)
    const late = run('LEAD_TIME_DISRUPTION', { extraDays: 14 }, [sku({ arrivals: [{ inDays: 5, units: 9, supplierId: 'sup-a', movable: true }, { inDays: 6, units: 4, supplierId: null, movable: false }] })]).byWeek.weeks
    expect(late.map((w) => w.base.openOrders).slice(0, 4)).toEqual([0, 13, 0, 0])
    expect(late.map((w) => w.scenario.openOrders).slice(0, 4)).toEqual([0, 4, 0, 9])
    expect([late.findIndex((w) => w.base.newOrder), late.findIndex((w) => w.scenario.newOrder)]).toEqual([2, 4])
  })
  it('another supplier: his days and his payment terms', () => {
    const { byWeek } = run('SUPPLIER_SWAP', { targetSupplierId: 'sup-b' }, [sku()])
    expect([byWeek.weeks.findIndex((w) => w.base.newOrder), byWeek.weeks.findIndex((w) => w.scenario.newOrder)]).toEqual([2, 3])
    // Net 30 → 25 January; Net 60 → 28 February, in the week of 22 February.
    expect(byWeek.weeks.filter((w) => w.scenarioCostCents).map((w) => [w.weekStart, w.scenarioCostCents])).toEqual([['2027-02-22', 45_000]])
  })
  it('as many weeks as the scenario looks ahead, 4 to 26', () => expect([1, 30, 90, 365].map(weeksOf)).toEqual([4, 5, 13, 26]))
  it('the window as days from today', () => {
    expect(windowDays({}, TODAY)).toEqual({ first: 0, last: Infinity })
    expect(windowDays({ fromDate: '2026-12-01', toDate: '2027-01-02' }, TODAY)).toEqual({ first: 0, last: 3 })
  })
})

describe('the 12-month plan', () => {
  const wants = (n: number, days = 500) => new Float64Array(days).fill(n)
  it('🔴 the first order is the stored suggestion, and later ones come from the reorder rule: at the sales of the lead time + the safety stock', () => {
    const s = sku({ orderNow: 50 }), plan = yearPlan(facts(s))
    expect(plan.months.map((m) => m.month)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11'])
    expect(plan.months[0].lines).toEqual([expect.objectContaining({ sku: 'JKT-1', units: 50, orderOn: TODAY, comesOn: '2027-01-13', totalCostCents: 50_000, risks: [], daysOut: 0 })])
    // 90 here and on the way, 2 a day, level 28 + 14 = 42: the next one after 24 days.
    expect(plan.months[1].lines[0]).toMatchObject({ units: 50, orderOn: '2027-01-22' })
    // All year: what sells is bought, but for the shelf at both ends.
    const bought = plan.months.reduce((n, m) => n + m.lines.reduce((k, l) => k + l.units, 0), 0)
    expect(Math.abs(bought - 335 * 2)).toBeLessThanOrEqual(60)
  })
  it('the minimum and the boxes of the supplier, a person\'s own size and level, a setting that is off, "not now" until a day', () => {
    const first = (over: Partial<PlanSku>) => { const s = sku({ orderNow: 0, ...over }), c = { sales: () => 1, arrivals: s.arrivals, order: () => terms(s), next: terms(s) }; return ordersAhead(s, c, wants(2), 365, 0)[0] }
    const terms = (s: PlanSku) => ({ lead: s.leadTimeDays, makingDays: null, unitCents: s.unitCents, supplier: { id: s.supplierId, name: null, country: null, paymentTerms: null } })
    expect(first({ onHand: 100, moq: 120, casePack: 25 })).toMatchObject({ day: 28, units: 125 })
    expect(first({ onHand: 100, own: { quantity: 77, level: 80 } })).toMatchObject({ day: 9, units: 77 })
    expect(first({ onHand: 100, waitDays: Infinity })).toBeUndefined()
    expect(first({ onHand: 100, waitDays: 40 })?.day).toBe(40)
  })
  it('🔴 at risk: sold out before the goods can come', () => {
    const plan = yearPlan(facts(sku({ onHand: 10, leadTimeDays: 30 })))
    // 10 pieces last 5 days, the goods come after 30.
    expect(plan.months[0].lines[0]).toMatchObject({ risks: ['LEAD_TIME'], daysOut: 25 })
    expect(plan.months.slice(1).flatMap((m) => m.lines.flatMap((l) => l.risks))).toEqual([])
  })
  it('🔴 at risk: the factory is closed while the goods are made (only a feast that is known)', () => {
    const at = (orderOn: string, over: Partial<Parameters<typeof closedWhile>[0]> = {}, country = 'CN') => closedWhile({ lead: 45, makingDays: null, unitCents: null, supplier: { id: 's', name: null, country, paymentTerms: null }, ...over }, orderOn)
    expect(at('2026-12-30')).toEqual({ feast: 'Chinese New Year', from: '2027-02-06', until: '2027-02-19' })
    expect(at('2027-02-19')?.from).toBe('2027-02-06')
    expect(at('2027-02-20')).toBeNull()
    // Made in 20 days and then at sea: it left before the feast.
    expect(at('2026-12-30', { makingDays: 20 })).toBeNull()
    expect(at('2026-12-30', {}, 'IT')).toBeNull()
    expect(yearPlan(facts(sku({ supplierCountry: 'cn', leadTimeDays: 45, onHand: 200 }))).months[0].lines[0].risks).toEqual(['CLOSED'])
  })
  it('a season of last year comes back, also for a SKU that sells nothing now', () => {
    const s = sku({ sku: 'GLV-9', velocity: 0, orderNow: 0, onHand: 0, safetyUnits: 0, usualUnits: 1, leadTimeDays: 10, demand: demand({ velocity: 0, firstSoldOn: '2024-01-01', months: new Map([['2026-10', 310]]) }) })
    const plan = yearPlan(facts(s)), units = plan.months.map((m) => m.lines.reduce((n, l) => n + l.units, 0))
    expect(units.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(310)
    expect(units.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(330)
    expect(plan.months.filter((_, i) => units[i] > 0).map((m) => m.month)).toEqual(['2027-09', '2027-10'])
  })
  it('with a what-if: the order of today gets the pieces of the what-if on top of what the drafts left, and the other price', () => {
    const s = sku({ orderNow: 20 }), change: WhatIfChange = { kind: 'SUPPLIER_SWAP', params: { targetSupplierId: 'sup-b' }, other }
    const row = { id: s.recId, sku: s.sku, baselineQty: 50, scenarioQty: 62, deltaQty: 12, baselineCostCents: 50_000, scenarioCostCents: 55_800, deltaCostCents: 5_800 }
    expect(yearPlan(facts(s), { change, rows: [row] }).months[0].lines[0]).toMatchObject({ units: 32, supplierName: 'Supplier B', unitCostCents: 900, comesOn: '2027-01-20' })
    expect(yearPlan(facts(s)).months[0].lines[0]).toMatchObject({ units: 20, supplierName: 'Supplier A', unitCostCents: 1000 })
  })
  it('says where the sales of a month come from, and how many SKUs have no year', () => {
    const known = sku({ demand: demand({ firstSoldOn: '2024-01-01', months: new Map([['2026-06', 60]]), forecast: new Map([['2026-12-28', 2]]), forecastUntil: '2027-03-29' }) })
    const plan = yearPlan(facts(known, sku({ sku: 'NEW-1' })))
    expect([plan.skus, plan.noYear]).toEqual([2, 1])
    expect(plan.months[0].made).toEqual({ forecast: 50, 'last-year': 0, today: 50 })
    expect(plan.months[6].made).toEqual({ forecast: 0, 'last-year': 50, today: 50 })
  })
})
