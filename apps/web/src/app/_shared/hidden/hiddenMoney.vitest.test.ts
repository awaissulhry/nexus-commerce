/**
 * A number that the server kept back (no key in the answer) says "Hidden" on every page: never €NaN, €0, a bare dash or "no cost",
 * and never takes the other numbers of the page with it (15-8, 25 December 2026). `null` stays "nobody knows it".
 */
import { describe, expect, it } from 'vitest'
import { csvColumns, overviewRows, tilesOf as stockTiles, type ApiProduct, type StockKpis } from '../../fulfillment/stock/_overview/overviewModel'
import { slowRows, slowTiles, tiedUpWords, type SlowAnswer } from '../../fulfillment/stock/_insights/insightsModel'
import { euros, flowSegments, replFlowFrom } from '../../fulfillment/replenishment/_shell/replFlow'
import { costHidden, familyOf, tiles, type SuggestionRow } from '../../fulfillment/replenishment/_suggestions/suggestionsModel'
import { eoqCsv, eoqRows, unitEuros, type EoqAnswer } from '../../fulfillment/replenishment/_insights/insightsModel'
import { slowRowWords, slowSummaryWords, type SlowMoversAnswer } from '../../fulfillment/replenishment/_insights/slowMoversModel'
import { cashHidden, type CashProjection } from '../../fulfillment/replenishment/_plan/cashFlowModel'
import { changedRows, resultCsv, resultSummary, resultWords, scenariosCsv, type RunOutput, type Scenario } from '../../fulfillment/replenishment/_plan/whatIfModel'
import { autoPoPatch, ceilingWords, dryRunLines, dryRunTiles, runRow, supplierEdit, type AutoPoRun, type AutoPoSupplier, type DryRunAnswer } from '../../fulfillment/replenishment/_rules/autoPoModel'
import { claimTitle } from '../../fulfillment/outbound/fba/send/sendReceivingModel'
import { euroCentsOf, euros as problemEuros, stakeOf, stakeSaid, tilesOf as problemTiles, type ProblemItem } from '../../fulfillment/inbound/_problems/problemsModel'
import { costOf, type WindowShipment } from '../../fulfillment/inbound/_window/windowModel'
import { atStakeWords, inboundStripFrom } from '../../fulfillment/inbound/_shell/inboundStripModel'
import { closePlanOf, totalWords } from '../../fulfillment/inbound/_closeShort/closeShortModel'
import { problemsSummary } from '../../fulfillment/inbound/_window/problemsModel'
import { scorecardRow, type ScorecardAnswer } from '../../fulfillment/inbound/_problems/reportModel'
import { atStakeOf, euro, qcRowOf, supplierParts, waitSummary, waitTotals, type QueueItem } from '../../fulfillment/inbound/_qc/qcModel'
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
  it('the column Value, its order and its file', () => {
    const size = { id: 'a', sku: 'A', name: 'A', isParent: false, parentId: null, totalStock: 9, totalReserved: 0, totalAvailable: 9, costPrice: 100, abcClass: null, lowStockThreshold: 5, childCount: 0, thumbnailUrl: null, stockLevels: [{ id: 'l', location: { id: 'm', code: 'MAIN', name: 'Main', type: 'WAREHOUSE' }, quantity: 9, reserved: 0, available: 9, reorderThreshold: null }] } as unknown as ApiProduct
    const said = (one: ApiProduct) => { const rows = overviewRows([one, { ...one, id: 'b', costPrice: null }], { location: [], sort: 'value' }); return rows.map((r) => csvColumns(() => '').find((c) => c.header.startsWith('Value'))!.value(r)) }
    expect(said(size)).toEqual([900, null])
    expect(said(without(size, 'costPrice'))[0]).toBe(HIDDEN_WORD)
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
  it('🔴 the strip keeps its counts (Fulfillment read "Counts not read · Try again" on every Inbound page)', () => {
    const strip = { expected: { count: 3, dueToday: 0 }, inTransit: { count: 1, late: 1, units: 150 }, receiving: { count: 7, notStarted: 2 }, qc: { units: 15, over7d: 0 }, done: { count: 10, closedShort: 0, days: 30 }, late: { count: 1, oldestDays: 3 }, problems: { open: 2, atStake: [{ currencyCode: 'EUR', cents: 8500 }], unpriced: 0 } }
    expect(atStakeWords(inboundStripFrom({ strip })!.problems)).toBe('€85 at stake')
    const hidden = inboundStripFrom(without({ strip }, 'atStake'))
    expect([hidden?.problems.open, hidden?.expected.count, hidden && atStakeWords(hidden.problems)]).toEqual([2, 3, 'value hidden'])
    expect(inboundStripFrom({ strip: { ...strip, problems: { ...strip.problems, atStake: 'x' } } }), 'a broken answer is still a failed read').toBeNull()
  })
  it('🔴 Quality check: "Hidden", not "not priced"', () => {
    const item = { itemId: 'i', sku: 'A', productName: 'A', product: { title: 'A', variant: null, thumbnailUrl: null }, quantityReceived: 7, quantityHeld: 2, quantityFailed: 0, heldSince: '2026-12-25T03:00:00Z', unitCostCents: 4000, shipment: { id: 's', type: 'SUPPLIER', status: 'RECEIVED', reference: 'R', supplier: { id: 'v', name: 'Test supplier' }, currencyCode: 'EUR', exchangeRate: null, purchaseOrder: null } }
    const said = (one: unknown) => { const rows = [qcRowOf(one as QueueItem, null)]; return [euro(atStakeOf(rows[0], 'HELD')), waitSummary(waitTotals(rows, 'HELD', Date.parse('2026-12-25T04:00:00Z')), 'HELD'), supplierParts(rows, 'HELD').length] }
    expect(said(item)).toEqual(['€80.00', '2 units held · €80.00 at stake', 1])
    expect(said({ ...item, unitCostCents: null })).toEqual(['not priced', '2 units held · €0.00 + 1 line not priced at stake', 0])
    expect(said(without(item, 'unitCostCents'))).toEqual([HIDDEN_WORD, '2 units held · value hidden', 0])
  })
  it('🔴 Close short and the problems of a delivery', () => {
    const shipment = { id: 's', status: 'PARTIALLY_RECEIVED', currencyCode: 'EUR', exchangeRate: null, items: [{ id: 'l', sku: 'A', product: null, quantityExpected: 10, quantityReceived: 8, unitCostCents: 4000, discrepancies: [] }], discrepancies: [{ id: 'd', status: 'REPORTED', reasonCode: 'SHORT_SHIP', costImpactCents: -8000, reportedAt: '2026-12-25T03:00:00Z' }] }
    const said = (one: unknown) => { const plan = closePlanOf(one as WindowShipment); return [plan.lines[0].unit.main, totalWords(plan), problemsSummary(one as WindowShipment).atStakeCents] }
    expect(said(shipment)).toEqual(['€40.00', '€80.00', 8000])
    expect(said(without(shipment, 'unitCostCents', 'costImpactCents'))).toEqual([HIDDEN_WORD, HIDDEN_WORD, NaN])
  })
  it('the spend of a supplier', () => {
    const answer = { supplierId: 'v', supplierName: 'Test supplier', spend: { totalCents: 100, eurCents: 100, currencyCode: 'EUR', poCount: 1, unconverted: [] } } as unknown as ScorecardAnswer
    expect([scorecardRow(answer, 0).spend, scorecardRow(without(answer, 'totalCents', 'eurCents'), 0).spend, scorecardRow({ ...answer, spend: undefined }, 0).spend]).toEqual(['€1.00', HIDDEN_WORD, '—'])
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

describe('what the server keeps back since 27 December 2026', () => {
  const rec = (sku: string, deltaQty: number, deltaCostCents: number) => ({ id: sku, sku, baselineQty: 10, scenarioQty: 10 + deltaQty, deltaQty, baselineCostCents: 40_000, scenarioCostCents: 40_000 + deltaCostCents, deltaCostCents })
  const output: RunOutput = { summary: { recsAffected: 2, totalUnitsDelta: 7, totalCostDeltaCents: 28_000, stockoutCount: 0 }, recommendations: [rec('A', 2, 8000), rec('B', 5, 20_000), rec('C', 0, 0)], warnings: [] }
  const hidden = without<RunOutput>(output, 'baselineCostCents', 'scenarioCostCents', 'deltaCostCents', 'totalCostDeltaCents')

  it('🔴 what-if: the costs are hidden, the units and the changed sizes stay', () => {
    expect(resultSummary(output)).toMatchObject({ affected: 2, unitsDelta: 7, costDeltaCents: 28_000, baseCostCents: 120_000, scenarioCostCents: 148_000 })
    const s = resultSummary(hidden)
    expect([s.affected, s.unitsDelta, s.costDeltaCents, s.baseCostCents, s.scenarioCostCents]).toEqual([2, 7, undefined, undefined, undefined])
    // C changes nothing: it does not come in because its cost is hidden. The biggest change stands first, in pieces.
    expect([changedRows(output), changedRows(hidden)].map((rows) => rows.map((r) => r.sku))).toEqual([['B', 'A'], ['B', 'A']])
    const run = { id: 'r', status: 'SUCCESS', recsAffected: 2, totalUnitsDelta: 7, totalCostDeltaCents: 28_000, startedAt: '2026-12-27T07:40:00Z' }
    const scenario = { id: 's', name: 'Later', kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 15 }, horizonDays: 90, runs: [without(run, 'totalCostDeltaCents')] } as unknown as Scenario
    expect(resultWords(scenario.runs![0])).toBe('2 SKUs · +7 u · cost hidden')
    expect(resultCsv(changedRows(hidden)).split('\n')[1]).toContain(`B,10,15,5,${HIDDEN_WORD},${HIDDEN_WORD}`)
    expect([resultCsv(changedRows(hidden)), scenariosCsv([scenario], [])].join()).not.toMatch(BROKEN)
    expect(scenariosCsv([scenario], [])).toContain(`,2,7,${HIDDEN_WORD}`)
  })

  it('🔴 automatic orders: the dry run, the runs and the limit of a supplier', () => {
    const line = { recommendationId: 'x', productId: 'p', sku: 'A', quantity: 4, unitCostCents: 4000, currency: 'EUR', decision: 'ORDER', skipReason: null }
    const dry = { runLogId: 'r', dryRun: true, eligibleCount: 1, posCreated: 1, declinedNoOptIn: 0, declinedQtyCeiling: 0, declinedCostCeiling: 0, declinedPerProductOptOut: 0, errorCount: 0,
      suppliers: [{ supplierId: 's', supplierName: 'Test supplier', optedIn: true, decision: 'WOULD_CREATE', declineReason: null, po: { lines: 1, totalQty: 4, totalCostCentsEur: 16_000 }, lines: [line] }] } as DryRunAnswer
    const kept = without<DryRunAnswer>(dry, 'unitCostCents', 'totalCostCentsEur', 'declinedCostCeiling')
    const said = (d: DryRunAnswer) => [dryRunTiles(d)[1].sub, dryRunLines(d)[0].value]
    expect([said(dry), said(kept)]).toEqual([['4 u · €160', '€160'], ['4 u · cost hidden', HIDDEN_WORD]])
    expect(JSON.stringify(dryRunTiles(kept))).not.toMatch(BROKEN)
    const run = { id: 'r', startedAt: '2026-12-27T04:00:00Z', finishedAt: null, triggeredBy: 'cron', dryRun: false, eligibleCount: 1, posCreated: 1, totalUnitsCreated: 4, totalCostCentsCreated: 16_000, declinedNoOptIn: 0, declinedQtyCeiling: 2, declinedCostCeiling: 1, declinedPerProductOptOut: 0, errorCount: 0 } as AutoPoRun
    expect([runRow(run), runRow(without(run, 'totalCostCentsCreated', 'declinedCostCeiling'))].map((r) => [r.cost, r.notDrafted])).toEqual([['€160', '3'], [HIDDEN_WORD, '2 or more']])
    const supplier = { id: 's', name: 'Test supplier', autoTriggerEnabled: true, autoTriggerMaxQtyPerPo: 500, autoTriggerMaxCostCentsPerPo: 1_500_000, autoTriggerEventPrep: false, updatedAt: '' } as AutoPoSupplier
    expect([ceilingWords(supplier, null), ceilingWords(without(supplier, 'autoTriggerMaxCostCentsPerPo'), null)]).toEqual(['most 500 u · €15,000 a PO', 'most 500 u · euro limit hidden a PO'])
  })

  it('🔴 the hidden euro limit of a supplier stays: nobody typed, so nothing is sent, and a tick sends only the tick', () => {
    const supplier = { id: 's', name: 'Test supplier', autoTriggerEnabled: false, autoTriggerMaxQtyPerPo: 500, autoTriggerMaxCostCentsPerPo: 1_500_000, autoTriggerEventPrep: false, updatedAt: '2026-12-27T08:00:00Z' } as AutoPoSupplier
    const hiddenLimit = without<AutoPoSupplier>(supplier, 'autoTriggerMaxCostCentsPerPo')
    expect([autoPoPatch(supplier, supplierEdit(supplier)), autoPoPatch(hiddenLimit, supplierEdit(hiddenLimit))]).toEqual([null, null])
    expect(autoPoPatch(hiddenLimit, { ...supplierEdit(hiddenLimit), enabled: true })).toEqual({ autoTriggerEnabled: true, expectedUpdatedAt: supplier.updatedAt })
  })

  it('🔴 a claim to Amazon: the value of the pieces is what they cost us', () => {
    const claim = { status: 'DRAFT', unitsMissing: 4, expectedCents: 28_760, currency: 'EUR' } as Parameters<typeof claimTitle>[0]
    expect([claimTitle(claim, null), claimTitle({ ...claim, expectedCents: null }, null), claimTitle(without(claim, 'expectedCents'), null)]).toEqual([
      'Claim draft · 4 units · value €287.60', 'Claim draft · 4 units · value not known (no cost)', 'Claim draft · 4 units · value hidden',
    ])
  })
})
