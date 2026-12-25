/**
 * A number that the server kept back (no key in the answer) says "Hidden" on every page: never €NaN, €0, a bare dash or "no cost",
 * and never takes the other numbers of the page with it (15-8, 25 December 2026). `null` stays "nobody knows it".
 */
import { describe, expect, it } from 'vitest'
import { tilesOf as stockTiles, type StockKpis } from '../../fulfillment/stock/_overview/overviewModel'
import { slowRows, slowTiles, tiedUpWords, type SlowAnswer } from '../../fulfillment/stock/_insights/insightsModel'
import { euros, flowSegments, replFlowFrom } from '../../fulfillment/replenishment/_shell/replFlow'
import { costHidden, familyOf, tiles, type SuggestionRow } from '../../fulfillment/replenishment/_suggestions/suggestionsModel'
import { eoqCsv, eoqRows, unitEuros, type EoqAnswer } from '../../fulfillment/replenishment/_insights/insightsModel'
import { slowRowWords, slowSummaryWords, type SlowMoversAnswer } from '../../fulfillment/replenishment/_insights/slowMoversModel'
import { cashHidden, type CashProjection } from '../../fulfillment/replenishment/_plan/cashFlowModel'
import { euroCentsOf, euros as problemEuros, stakeOf, stakeSaid, tilesOf as problemTiles, type ProblemItem } from '../../fulfillment/inbound/_problems/problemsModel'
import { costOf } from '../../fulfillment/inbound/_window/windowModel'
import { costView, tilesFor, type AnalyticsAnswer } from '../../fulfillment/outbound/analytics/_analytics/analyticsModel'
import { HIDDEN_WORD, isHidden, shownOr } from './hiddenMoney'

/** What the server does: the key is gone. */
const without = <T,>(answer: unknown, ...keys: string[]): T => JSON.parse(JSON.stringify(answer, (key, value) => (keys.includes(key) ? undefined : value))) as T
const BROKEN = /NaN|undefined|no cost|without a cost/i

it('hidden is not unknown', () => {
  expect([isHidden(undefined), isHidden(null), isHidden(0)]).toEqual([true, false, false])
  expect([shownOr(undefined, String), shownOr(7, String)]).toEqual([HIDDEN_WORD, '7'])
})

describe('Stock', () => {
  it('Value at cost: Hidden with its reason; the other tiles stay', () => {
    const kpis = { totalStockUnits: 9, totalReserved: 1, totalAvailable: 8, inTransitUnits: 0, inTransitTransfers: 0, totalStockValue: 6423.93, skusWithoutCost: 2 } as StockKpis
    const value = (k: StockKpis) => stockTiles(k).own.find((t) => t.id === 'value')!
    expect(value(kpis).value).toBe('€6,424')
    expect(value(without(kpis, 'totalStockValue'))).toMatchObject({ value: HIDDEN_WORD, hint: expect.stringContaining('right to see money') })
    expect(stockTiles(without(kpis, 'totalStockValue')).own[0].value).toBe('9')
    expect(stockTiles(null).own[4].value).toBe('—')
  })
  it('capital tied up', () => {
    const answer = { rows: [{ productId: 'a', sku: 'A', name: 'A', totalStock: 9, unitCost: 100, capitalTiedUpCents: 900, daysSinceLastMovement: 200, bucket: 'DORMANT' }] } as unknown as SlowAnswer
    const said = (a: SlowAnswer) => tiedUpWords(slowTiles(slowRows(a.rows), null).dormantCapital, (c) => `€${c}`)
    expect(said(answer)).toBe('€900 tied up')
    expect(said(without(answer, 'capitalTiedUpCents', 'unitCost'))).toBe('value hidden')
  })
})

describe('Replenishment', () => {
  const flow = { toDecide: { count: 3, critical: 1, suppliers: 2 }, drafts: { count: 2, eurCents: 100, foreignCount: 0 }, sent: { count: 1, eurCents: 5, foreignCount: 0, late: 0 }, onTheWay: { count: 1, nextExpectedAt: null }, received7d: { count: 0 }, workOrders: { count: 0 }, dismissed14d: { count: 0 }, readAt: '2026-12-25T00:00:00Z' }
  it('🔴 the strip keeps its counts', () => {
    expect(replFlowFrom({ ...flow, drafts: { count: 2, eurCents: null, foreignCount: 0 } })).toBeNull()
    expect(flowSegments(replFlowFrom(without(flow, 'eurCents'))).slice(0, 3).map((s) => s.value)).toEqual([3, 2, 1])
  })
  const row = { productId: 'a', parentId: 'p', sku: 'A', name: 'A', reorderQuantity: 5, unitCostCents: 7137, unitCostCurrency: 'EUR', needsReorder: true, urgency: 'HIGH', effectiveStock: 0, reorderPoint: 5, totalAvailable: 0 } as unknown as SuggestionRow
  it('🔴 Working capital and Value to order', () => {
    const kpis = { workingCapital: { totalCents: 64239, withoutCost: 1 } }
    const of = (rows: SuggestionRow[], k: typeof kpis) => Object.fromEntries(tiles({ rows, kpis: k, stockouts: null }).map((t) => [t.id, t]))
    expect([of([row], kpis).capital.value, of([row], kpis).value.value]).toEqual(['€642', '€357'])
    const hidden = of([without(row, 'unitCostCents')], without(kpis, 'totalCents'))
    expect([hidden.capital.value, hidden.value.value, hidden.value.hint]).toEqual([HIDDEN_WORD, HIDDEN_WORD, '1 SKUs'])
    expect(euros(NaN)).toBe(HIDDEN_WORD)
  })
  it('a family and slow movers', () => {
    const hidden = without<SuggestionRow>(row, 'unitCostCents')
    expect([costHidden(row), costHidden(hidden), costHidden({ unitCostCents: null })]).toEqual([false, true, false])
    expect(familyOf('p', [row], [row]).valueCents).toBe(35685)
    expect(familyOf('p', [hidden], [hidden]).valueCents).toBeNaN()
    const slow = { totals: { rows: 1, totalCapitalTiedUpCents: 900, withoutCost: 0, totalUnits: 9 }, rows: [{ totalStock: 9, capitalTiedUpCents: 900, daysSinceLastMovement: 200, bucket: 'DORMANT' }] } as unknown as SlowMoversAnswer
    const plain = without<SlowMoversAnswer>(slow, 'totalCapitalTiedUpCents', 'capitalTiedUpCents')
    expect(slowSummaryWords(plain)).toBe('1 SKU · capital tied up: hidden · 9 units')
    expect(slowRowWords(plain.rows[0]).capital).toBe(HIDDEN_WORD)
  })
  it('how many to order: the cost of an order and of a piece, on the page and in the file', () => {
    const answer = { recommendations: [{ stockLevelId: 's', productId: 'a', sku: 'A', name: 'A', thumbnailUrl: null, location: null, currentReorderQuantity: 5, inputs: { annualDemand: 100, orderCostCents: 1500, costCents: 7137 }, recommendation: { eoq: 20 } }] } as unknown as EoqAnswer
    const said = (a: EoqAnswer) => { const rows = eoqRows(a)!; return [unitEuros(rows[0].orderCostCents), unitEuros(rows[0].unitCostCents), eoqCsv(rows).split('\n')[1]] }
    expect(said(answer).slice(0, 2)).toEqual(['€15.00', '€71.37'])
    const hidden = said(without(answer, 'orderCostCents', 'costCents'))
    expect(hidden.slice(0, 2)).toEqual([HIDDEN_WORD, HIDDEN_WORD])
    expect(hidden[2]).toContain(`${HIDDEN_WORD},${HIDDEN_WORD},20`)
    expect(hidden[2]).not.toMatch(BROKEN)
  })
  it('the cash flow tab knows that its sums were kept back', () => {
    const week = { weekStart: '2026-12-21', outflowCents: 1, inflowCents: 0, netCents: -1, overdueCents: 0, startingBalanceCents: 0, endingBalanceCents: 0, health: 'OK', items: [] }
    const plan = { cashOnHandCents: null, dailyRevenueCents: 0, openPoCount: 1, speculativeRecCount: 0, overdueCents: 0, buckets: [week] } as CashProjection
    expect([cashHidden(plan), cashHidden(without(plan, 'netCents')), cashHidden(null), cashHidden({ ...plan, buckets: [] })]).toEqual([false, true, false, false])
  })
})

describe('Inbound', () => {
  const problem = { costImpactCents: -8500, shipment: { id: 's', currencyCode: 'EUR', exchangeRate: null } } as unknown as ProblemItem
  it('🔴 Problems: at stake', () => {
    const cents = (p: ProblemItem) => stakeOf([{ euroCents: euroCentsOf(p, new Map()) }])
    expect(cents(problem)).toEqual({ cents: 8500, unpriced: 0 })
    const hidden = cents(without(problem, 'costImpactCents'))
    expect([problemEuros(hidden.cents), stakeSaid(hidden.cents, 'at stake'), hidden.unpriced]).toEqual([HIDDEN_WORD, 'value hidden', 0])
    const tile = problemTiles({ counts: null, kpis: { openProblems: 1, unpricedProblems: 0 }, open: null, disputed: null, closed: null }).find((t) => t.id === 'stake')!
    expect(tile).toMatchObject({ value: HIDDEN_WORD, hint: expect.stringContaining('right to see money') })
  })
  it('the unit cost of a line', () => {
    expect([costOf({ unitCostCents: undefined }, { currencyCode: 'EUR', exchangeRate: null }).main, costOf({ unitCostCents: null }, { currencyCode: 'EUR', exchangeRate: null }).main]).toEqual([HIDDEN_WORD, 'No cost'])
  })
})

it('🔴 Outbound › Analytics: what labels cost', () => {
  const answer = {
    totals: { shipped: 2, totalCostCents: 1702, avgCostCents: 851 }, sla: { late: 0, onTime: 2 }, timeToShipHours: { median: 5, p95: 6, p99: 6, count: 2 }, trend: [{ day: '2026-12-24', ships: 2, costCents: 1702, costCount: 2 }], insights: [], byMarketplaceSLA: [],
    byCarrier: [{ carrierCode: 'SENDCLOUD', count: 2, costCount: 2, totalCostCents: 1702, avgCostCents: 851, estimated: true, lateCount: 0, onTimeCount: 2, lateRate: 0 }],
    cost: { estimatedCostCents: 1702, estimated: true, coverage: { withCost: 2, total: 2 }, bySource: [{ source: 'CARRIER', count: 2, totalCostCents: 1702, estimated: true }] },
  } as unknown as AnalyticsAnswer
  const hidden = without<AnalyticsAnswer>(answer, 'totalCostCents', 'avgCostCents', 'estimatedCostCents', 'costCents')
  const label = (a: AnalyticsAnswer) => tilesFor(a).find((t) => t.label === 'Average label cost')!
  expect(label(answer)).toMatchObject({ value: '€8.51', estimated: true })
  expect(label(hidden)).toMatchObject({ value: HIDDEN_WORD, estimated: false })
  expect(costView(hidden)).toMatchObject({ sub: 'What labels cost is hidden for you', rows: [{ cost: HIDDEN_WORD, share: HIDDEN_WORD, bar: null }] })
  expect(JSON.stringify([label(hidden), costView(hidden).rows, costView(hidden).sub])).not.toMatch(BROKEN)
})
