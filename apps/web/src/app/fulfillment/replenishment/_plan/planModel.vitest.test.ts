import { describe, expect, it } from 'vitest'
import {
  addDays, answerError, conflictOf, dayRange, dayWords, daysBetween, euros, readFailedWords, romeToday, signedEuros, signedUnits, whenWords,
} from './planWords'
import {
  barDays, balanceState, cashConflict, cashTiles, cashText, filterWeeks, floorOf, itemWhat, lowestPoint, lowestWords, parseCash, parseHorizon,
  payments, runningBalances, weekLine, weekRows, weeksWords, type CashProjection,
} from './cashFlowModel'
import {
  brandOptions, brandWords, changedRows, costSum, costWords, createBody, emptyForm, filterScenarios, formErrors, formOf, lastRunWords, noteWords, patchBody, pickScenario, resultCsv, resultSummary,
  resultWords, scenarioDates, scenarioLine, type RunOutput, type Scenario,
} from './whatIfModel'
import {
  deadlineWords, eventBanner, eventBody, eventErrors, eventFormOf, filterEvents, formDeadlineWords, inView, joinEvents, lastDayToPo, readOnly,
  sourceWords, suggestionsForEvent, whereWords, type RetailEvent, type UpcomingEvent,
} from './eventsModel'

const NOW = new Date('2026-12-14T09:40:00Z') // 10:40 in Rome

describe('money words (€ full euros)', () => {
  it('writes whole euros with commas, never 10× or K', () => {
    expect(euros(6_000_000)).toBe('€60,000')
    expect(euros(14_821_000)).toBe('€148,210')
    expect(euros(99_999_900)).toBe('€999,999')
    expect(euros(-248_200)).toBe('−€2,482')
    expect(euros(null)).toBe('—')
  })
  it('signs a change', () => {
    expect(signedEuros(331_200)).toBe('+€3,312')
    expect(signedEuros(-64_000)).toBe('−€640')
    expect(signedEuros(10)).toBe('€0')
    expect(signedUnits(96)).toBe('+96')
    expect(signedUnits(-4)).toBe('−4')
    expect(signedUnits(0)).toBe('0')
  })
})

describe('dates (calendar days unshifted, instants on the Rome clock)', () => {
  it('a day stays the day it names', () => {
    expect(dayWords('2026-12-14')).toBe('14 Dec')
    expect(dayWords('2026-12-18', { weekday: true })).toBe('Fri 18 Dec')
    expect(dayWords('2027-02-28T00:00:00.000Z', { year: true })).toBe('28 Feb 2027')
  })
  it('spans', () => {
    expect(dayRange('2026-12-14', '2026-12-20')).toBe('14 – 20 Dec')
    expect(dayRange('2027-01-02', '2027-02-15')).toBe('2 Jan – 15 Feb')
    expect(dayRange('2026-11-20', '2026-12-01', { year: true })).toBe('20 Nov – 1 Dec 2026')
    expect(dayRange('2026-12-20', '2027-01-06', { year: true })).toBe('20 Dec 2026 – 6 Jan 2027')
    expect(dayRange('2027-03-01', null)).toBe('from 1 Mar')
  })
  it('Rome today, day arithmetic', () => {
    expect(romeToday(new Date('2026-12-14T23:30:00Z'))).toBe('2026-12-15') // 00:30 in Rome
    expect(daysBetween('2026-12-14', '2026-12-18')).toBe(4)
    expect(addDays('2027-03-01', -75)).toBe('2026-12-16')
  })
  it('instants in Rome time', () => {
    expect(whenWords('2026-12-14T07:40:00Z', NOW)).toBe('today 08:40')
    expect(whenWords('2026-12-10T08:12:00Z', NOW)).toBe('10 Dec 09:12')
    expect(whenWords('2025-12-10T08:12:00Z', NOW)).toBe('10 Dec 2025 09:12')
  })
})

describe('409 and read-failed words', () => {
  it('a 409 keeps the server sentence, code and hint', () => {
    expect(conflictOf(409, { error: 'Someone changed this scenario since you opened it. Reload it and try again.', code: 'STALE_SCENARIO' }))
      .toEqual({ sentence: 'Someone changed this scenario since you opened it. Reload it and try again.', code: 'STALE_SCENARIO', hint: null })
    expect(conflictOf(409, { error: 'This event sets sale prices. Edit it in Pricing.', code: 'EVENT_READ_ONLY', hint: 'Open in Pricing' })?.hint).toBe('Open in Pricing')
    expect(conflictOf(409, null)?.sentence).toMatch(/Nothing was saved/)
    expect(conflictOf(400, { error: 'x' })).toBeNull()
  })
  it('a failed read is not empty', () => {
    expect(readFailedWords('HTTP 502')).toBe('Nexus answered 502. Nothing was changed.')
    expect(answerError({ error: 'name required' }, 400)).toBe('name required')
    expect(answerError(null, null)).toBe('Nexus did not answer.')
  })
})

// ── Cash flow ───────────────────────────────────────────────────────────────────────────────────────────────────────

const proj = (cash: number | null): CashProjection => ({
  cashOnHandCents: cash, dailyRevenueCents: 40_714, openPoCount: 2, speculativeRecCount: 1, overdueCents: 82_800,
  buckets: [
    {
      weekStart: '2026-12-14', outflowCents: 0, inflowCents: 0, netCents: 0, overdueCents: 82_800, startingBalanceCents: 0, endingBalanceCents: 0, health: 'OK',
      items: [
        { kind: 'PO_DUE', label: 'Overdue · PO-2611 · Brescia Leather srl (30d)', cents: -82_800, refId: 'po1', payableDate: '2026-11-30', overdue: true },
        { kind: 'PO_DUE', label: 'PO-2602 · Casco Lab Srl (0d)', cents: -879_200, refId: 'po2', payableDate: '2026-12-16' },
        { kind: 'REC_DUE', label: 'XAVIA-HLM-BLK-M · 64u · Casco Lab', cents: -320_000, refId: 'p1', payableDate: '2026-12-18' },
        { kind: 'SALES_FORECAST', label: 'Sales forecast (trailing 30d × 7)', cents: 285_000, payableDate: '2026-12-14' },
      ],
    },
    {
      weekStart: '2026-12-21', outflowCents: 0, inflowCents: 0, netCents: 0, overdueCents: 0, startingBalanceCents: 0, endingBalanceCents: 0, health: 'OK',
      items: [
        { kind: 'WO_DUE', label: 'GALE-JKT-BLK-M · 20u (work order)', cents: -6_000_000, refId: 'p2', payableDate: '2026-12-21' },
        { kind: 'SALES_FORECAST', label: 'Sales forecast (trailing 30d × 7)', cents: 285_000, payableDate: '2026-12-21' },
      ],
    },
  ],
})

describe('cash flow: running sum and sign', () => {
  it('running balance = cash + Σ(in − out); no cash → no balance', () => {
    expect(runningBalances(1000, [-200, 50, -900])).toEqual([800, 850, -50])
    expect(runningBalances(null, [-200, 50])).toEqual([null, null])
  })
  it('splits money out by kind and keeps every bar above the line', () => {
    const rows = weekRows(proj(6_000_000))
    expect(rows[0]).toMatchObject({ openPoCents: 962_000, plannedCents: 320_000, workOrderCents: 0, outCents: 1_282_000, inCents: 285_000 })
    expect(rows[0].balanceCents).toBe(6_000_000 - 1_282_000 + 285_000)
    expect(rows[1].balanceCents).toBe(rows[0].balanceCents! - 6_000_000 + 285_000)
    const bars = barDays(rows)
    expect(bars.every(b => b.value >= 0 && Object.values(b.parts).every(v => v >= 0))).toBe(true)
    expect(bars[0]).toMatchObject({ value: 12_820, parts: { open: 9_620, planned: 3_200, wo: 0 } })
  })
  it('states: below 0 (bad), below the 20 % floor (low), else OK', () => {
    expect(floorOf(6_000_000)).toBe(1_200_000)
    expect(balanceState(-1, 1_200_000)).toBe('below-zero')
    expect(balanceState(248_200, 1_200_000)).toBe('low')
    expect(balanceState(5_003_000, 1_200_000)).toBe('ok')
    expect(balanceState(null, null)).toBeNull()
    const rows = weekRows(proj(6_000_000))
    expect(rows.map(r => r.state)).toEqual(['ok', 'below-zero'])
  })
  it('lowest point and its words', () => {
    const rows = weekRows(proj(6_000_000))
    const lp = lowestPoint(rows, 6_000_000)!
    expect(lp.weeks).toEqual(['2026-12-21'])
    expect(lp.state).toBe('below-zero')
    expect(lowestWords(lp)).toMatch(/^Lowest balance −€\d/)
    expect(lowestPoint(weekRows(proj(null)), null)).toBeNull()
    expect(weeksWords(['2027-02-08', '2027-02-15'])).toBe('weeks of 8 and 15 Feb')
    expect(weeksWords(['2026-12-28', '2027-01-04'])).toBe('weeks of 28 Dec and 4 Jan')
  })
  it('week line, payments (overdue first) and tiles', () => {
    const rows = weekRows(proj(6_000_000))
    expect(weekLine(rows[0])).toBe('Week of 14 Dec: €12,820 out (PO-2611 (overdue), PO-2602, 1 planned order) · €2,850 in · balance €50,030')
    const pay = payments(rows[0])
    expect(pay.map(p => p.payOn)).toEqual(['Overdue', '16 Dec', '18 Dec'])
    expect(pay[0]).toMatchObject({ what: 'PO-2611 · Brescia Leather srl', poNumber: 'PO-2611', payOn: 'Overdue', cents: 82_800 })
    expect(itemWhat({ kind: 'WO_DUE', label: 'GALE-JKT-BLK-M · 20u (work order)', cents: -1, payableDate: '' })).toBe('GALE-JKT-BLK-M · 20u')
    const tiles = cashTiles(proj(6_000_000), rows, 13)
    expect(tiles.find(t => t.id === 'cash')?.value).toBe('€60,000')
    expect(tiles.find(t => t.id === 'out')?.value).toBe('€72,820')
    expect(cashTiles(proj(null), weekRows(proj(null)), 13).find(t => t.id === 'lowest')?.value).toBe('—')
  })
  it('search and kind filter keep whole weeks', () => {
    const rows = weekRows(proj(6_000_000))
    expect(filterWeeks(rows, 'po-2602', []).map(r => r.id)).toEqual(['2026-12-14'])
    expect(filterWeeks(rows, '', ['wo']).map(r => r.id)).toEqual(['2026-12-21'])
    expect(filterWeeks(rows, '', []).length).toBe(2)
  })
  it('typed cash on hand', () => {
    expect(parseCash('60,000')).toEqual({ cents: 6_000_000, error: null })
    expect(parseCash('€ 60 000')).toEqual({ cents: 6_000_000, error: null })
    expect(parseCash('60.000')).toEqual({ cents: 6_000_000, error: null })
    expect(parseCash('')).toEqual({ cents: null, error: null })
    expect(parseCash('-5').error).toMatch(/below 0/)
    expect(parseCash('6o').error).toMatch(/whole euros/)
    expect(cashText(5_500_000)).toBe('55,000')
    expect(parseHorizon('26')).toBe(26)
    expect(parseHorizon('7')).toBe(13)
  })
  it('save guard: someone saved first → the 409 sentence, the typed number kept', () => {
    expect(cashConflict(6_000_000, 6_000_000, 7_000_000)).toBeNull()
    expect(cashConflict(6_000_000, 5_500_000, 6_000_000)).toBe('Someone changed this first: cash on hand was saved €55,000. Yours (€60,000) stays in the field until you save again.')
  })
})

// ── What-if ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const scen = (over: Partial<Scenario> = {}): Scenario => ({
  id: 's1', name: 'Shenzhen delay +15 days', description: 'Chinese New Year 2027', kind: 'LEAD_TIME_DISRUPTION',
  params: { extraDays: 15, supplierId: 'sup1', fromDate: '2027-01-01', toDate: '2027-02-28' }, horizonDays: 90, isSaved: true,
  createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-10T10:00:00Z', runs: [], ...over,
})
const SUPPLIERS = [{ id: 'sup1', name: 'Shenzhen Ridewear Co.' }, { id: 'sup2', name: 'Helmet Works GmbH' }]

describe('what-if', () => {
  it('list words', () => {
    expect(scenarioLine(scen(), SUPPLIERS)).toBe('+15 d lead time · Shenzhen Ridewear Co.')
    expect(scenarioLine(scen({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 40, skuFilter: ['GALE-*'] } }), SUPPLIERS)).toBe('+40 % sales · GALE-*')
    expect(scenarioLine(scen({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 40, brandFilter: ['GALE'] } }), SUPPLIERS)).toBe('+40 % sales · GALE')
    expect(scenarioLine(scen({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 40, brandFilter: ['GALE', '', 'ALPINE'], skuFilter: ['J-*'] } }), SUPPLIERS)).toBe('+40 % sales · GALE, No brand +1, only J-*')
    expect(scenarioLine(scen({ kind: 'SUPPLIER_SWAP', params: { skuFilter: ['XAVIA-HLM*'], targetSupplierId: 'sup2' } }), SUPPLIERS)).toBe('XAVIA-HLM* → Helmet Works GmbH')
    expect(scenarioDates(scen())).toBe('1 Jan – 28 Feb 2027')
    expect(scenarioDates(scen({ params: {} }))).toBe('Next 90 days')
    expect(lastRunWords(null)).toBe('Not run yet')
    const run = { id: 'r1', status: 'SUCCESS', recsAffected: 6, totalUnitsDelta: 96, totalCostDeltaCents: 331_200, startedAt: '2026-12-14T07:40:00Z' }
    expect(lastRunWords(run, NOW)).toBe('Ran today 08:40')
    expect(resultWords(run)).toBe('6 SKUs · +96 u · +€3,312')
    expect(resultWords({ ...run, status: 'FAILED' })).toBe('—')
  })
  it('filter and pick (last run first)', () => {
    const a = scen({ id: 'a', runs: [{ id: 'r', status: 'SUCCESS', recsAffected: 1, totalUnitsDelta: 1, totalCostDeltaCents: 1, startedAt: '2026-12-10T08:00:00Z' }] })
    const b = scen({ id: 'b', kind: 'SUPPLIER_SWAP', isSaved: false, runs: [{ id: 'r2', status: 'SUCCESS', recsAffected: 1, totalUnitsDelta: 1, totalCostDeltaCents: 1, startedAt: '2026-12-14T07:40:00Z' }] })
    expect(pickScenario([a, b], null)?.id).toBe('b')
    expect(pickScenario([a, b], 'a')?.id).toBe('a')
    expect(pickScenario([], null)).toBeNull()
    expect(filterScenarios([a, b], '', ['SUPPLIER_SWAP'], 'all').map(s => s.id)).toEqual(['b'])
    expect(filterScenarios([a, b], '', [], 'saved').map(s => s.id)).toEqual(['a'])
  })
  it('result: summary, changed rows, run-out notes', () => {
    const out: RunOutput = {
      summary: { recsAffected: 2, totalUnitsDelta: 48, totalCostDeltaCents: 165_600, stockoutCount: 1 },
      recommendations: [
        { id: '1', sku: 'GALE-JKT-GRY-M', baselineQty: 120, scenarioQty: 120, deltaQty: 0, baselineCostCents: 414_000, scenarioCostCents: 414_000, deltaCostCents: 0 },
        { id: '2', sku: 'GALE-JKT-BLK-M', baselineQty: 216, scenarioQty: 264, deltaQty: 48, baselineCostCents: 745_200, scenarioCostCents: 910_800, deltaCostCents: 165_600, note: 'would stockout — only 12d cover, new LT 45d' },
      ],
      warnings: [],
    }
    const s = resultSummary(out)
    expect(s).toMatchObject({ baseUnits: 336, scenarioUnits: 384, baseCostCents: 1_159_200, scenarioCostCents: 1_324_800 })
    expect(s.runOut.map(r => r.sku)).toEqual(['GALE-JKT-BLK-M'])
    expect(changedRows(out).map(r => r.sku)).toEqual(['GALE-JKT-BLK-M'])
    expect(noteWords(out.recommendations[1])).toBe('Runs out: 12 d of cover, new lead time 45 d')
  })
  it('🔴 a cost that is not known is "Not known", never €0, and each sum says how many SKUs are missing in it', () => {
    const rec = (sku: string, base: number | null, scen: number | null, delta: number | null, deltaQty = 5) => ({ id: sku, sku, baselineQty: 10, scenarioQty: 10 + deltaQty, deltaQty, baselineCostCents: base, scenarioCostCents: scen, deltaCostCents: delta })
    const out = (recommendations: RunOutput['recommendations'], total: number): RunOutput => ({ summary: { recsAffected: recommendations.length, totalUnitsDelta: 5, totalCostDeltaCents: total, stockoutCount: 0 }, recommendations, warnings: [] })
    const mixed = out([rec('A', 10_000, 15_000, 5_000), rec('B', null, null, null)], 5_000), blind = out([rec('B', null, null, null)], 0)
    expect(costWords(null)).toBe('Not known')
    expect(costSum(resultSummary(mixed))).toEqual({ value: '+€50', hint: '€100 → €150, without 1 SKU whose cost is not known' })
    expect(costSum(resultSummary(blind))).toEqual({ value: 'Not known', hint: 'the cost of 1 SKU is not known' })
    expect(resultCsv(mixed.recommendations).split('\n')[2]).toContain('Not known,Not known')
    // A run of before wrote 0 for it: pieces that cost nothing are pieces of an unknown cost.
    expect(costSum(resultSummary(out([rec('A', 10_000, 15_000, 5_000), rec('B', 0, 0, 0)], 5_000))).hint).toContain('without 1 SKU')
    const run = { id: 'r1', status: 'SUCCESS', recsAffected: 6, totalUnitsDelta: 96, startedAt: '2026-12-14T07:40:00Z' }
    expect(resultWords({ ...run, totalCostDeltaCents: 331_200, costNotKnown: 2 })).toBe('6 SKUs · +96 u · +€3,312, 2 without a cost')
    expect(resultWords({ ...run, totalCostDeltaCents: 0, costNotKnown: 6 })).toBe('6 SKUs · +96 u · cost not known')
    expect(resultWords({ ...run, totalCostDeltaCents: undefined, costNotKnown: 6 })).toBe('6 SKUs · +96 u · cost hidden')
  })
  it('form: typed params, errors, PATCH with expectedUpdatedAt and cleared keys as null', () => {
    const f = formOf(scen())
    expect(f).toMatchObject({ kind: 'LEAD_TIME_DISRUPTION', extraDays: '15', supplierId: 'sup1', fromDate: '2027-01-01', note: 'Chinese New Year 2027' })
    expect(formErrors({ ...f, extraDays: '-3' }).extraDays).toBeDefined()
    expect(formErrors({ ...f, toDate: '2026-12-01' }).toDate).toBeDefined()
    expect(formErrors({ ...emptyForm('SUPPLIER_SWAP'), name: 'x' }).targetSupplierId).toBeDefined()
    expect(formErrors(f)).toEqual({})
    const body = patchBody({ ...f, supplierId: '', skus: 'GALE-*, GALE-*  XAVIA-1' }, scen())
    expect(body.expectedUpdatedAt).toBe('2026-12-10T10:00:00Z')
    expect(body.params).toEqual({ fromDate: '2027-01-01', toDate: '2027-02-28', skuFilter: ['GALE-*', 'XAVIA-1'], brandFilter: null, extraDays: 15, supplierId: null })
    expect(createBody({ ...emptyForm('PROMOTIONAL_UPLIFT'), name: 'BF', upliftPct: '+40' })).toMatchObject({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 40 }, isSaved: true })
  })
})

// ── Events ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const ev = (over: Partial<RetailEvent> = {}): RetailEvent => ({
  id: 'e1', name: 'Spring season', startDate: '2027-03-01', endDate: '2027-04-30', channel: null, marketplace: 'IT', productType: 'jacket',
  expectedLift: 1.8, prepLeadTimeDays: 75, description: null, isActive: true, source: 'CUSTOM', editable: true, readOnlyReason: null,
  updatedAt: '2026-12-10T10:00:00Z', ...over,
})

describe('events', () => {
  it('the read-only rule: only an editable (CUSTOM, no price action) event is changed here', () => {
    expect(readOnly(ev())).toBe(false)
    expect(readOnly(ev({ editable: false, readOnlyReason: 'PRICING' }))).toBe(true)
    expect(sourceWords(ev())).toBe('from Nexus')
    expect(sourceWords(ev({ editable: false, readOnlyReason: 'PRICING' }))).toBe('from Pricing › Sales and offers')
    expect(sourceWords(ev({ editable: false, readOnlyReason: 'CALENDAR' }))).toBe('from the calendar')
  })
  it('last day to PO and its tag', () => {
    expect(lastDayToPo('2027-03-01', 75)).toBe('2026-12-16')
    expect(deadlineWords(ev(), '2026-12-14')).toEqual({ day: '16 Dec', tag: '2 d left', tone: 'warning' })
    expect(deadlineWords(ev(), '2026-12-15')).toMatchObject({ tag: 'Tomorrow' })
    expect(deadlineWords(ev({ startDate: '2026-12-14', endDate: '2026-12-20', prepLeadTimeDays: 32 }), '2026-12-14')).toEqual({ day: null, tag: 'Prep window passed (12 Nov)', tone: 'danger' })
    expect(deadlineWords(ev({ prepLeadTimeDays: 30 }), '2026-12-14')).toMatchObject({ tag: '47 d', tone: 'info' })
  })
  it('where, view, filters, join', () => {
    expect(whereWords(ev())).toBe('All channels · IT · jacket')
    expect(whereWords(ev({ channel: 'AMAZON', marketplace: 'IT,DE', productType: null }))).toBe('Amazon · IT DE')
    expect(inView(ev({ startDate: '2028-01-01', endDate: '2028-01-05' }), 'next-12', '2026-12-14')).toBe(false)
    expect(inView(ev({ startDate: '2026-11-01', endDate: '2026-11-05' }), 'next-12', '2026-12-14')).toBe(false)
    const rows = joinEvents([ev(), ev({ id: 'e2', editable: false, readOnlyReason: 'PRICING', channel: 'AMAZON' })], [
      { id: 'e2', name: 'x', startDate: '', endDate: '', expectedLift: 1.8, prepDeadline: '', daysUntilStart: 1, daysUntilDeadline: 1, skuCount: 28, needPoCount: 3, skus: [] },
    ])
    expect(rows.map(r => r.skuCount)).toEqual([null, 28])
    expect(filterEvents(rows, { q: '', sources: ['pricing'], channels: [], view: 'all', today: '2026-12-14' }).map(r => r.id)).toEqual(['e2'])
    expect(filterEvents(rows, { q: '', sources: [], channels: ['AMAZON'], view: 'all', today: '2026-12-14' }).map(r => r.id)).toEqual(['e2'])
    expect(suggestionsForEvent('e 1')).toBe('/fulfillment/replenishment?event=e%201')
  })
  it('banner: the nearest deadline ahead with SKUs to order', () => {
    const up: UpcomingEvent[] = [
      { id: 'a', name: 'Christmas', startDate: '2026-12-14', endDate: '2026-12-20', expectedLift: 1.6, prepDeadline: '2026-11-12', daysUntilStart: 0, daysUntilDeadline: -32, skuCount: 42, needPoCount: 5, skus: [] },
      { id: 'b', name: 'Saldi invernali', startDate: '2027-01-02', endDate: '2027-02-15', expectedLift: 1.4, prepDeadline: '2026-12-18', daysUntilStart: 19, daysUntilDeadline: 4, skuCount: 61, needPoCount: 9, skus: [] },
    ]
    expect(eventBanner(up)).toEqual({
      id: 'b', needPoCount: 9,
      title: 'Saldi invernali: last day to PO is Fri 18 Dec (4 days)',
      text: '61 SKUs get a ×1.4 lift from 2 Jan. 9 of them still need a PO. The same banner shows on Suggestions.',
    })
    expect(eventBanner([{ ...up[1], needPoCount: 0 }])).toBeNull()
  })
  it('form: errors, last-day words, body with expectedUpdatedAt', () => {
    const f = eventFormOf(ev())
    expect(eventErrors(f)).toEqual({})
    expect(eventErrors({ ...f, endDate: '2027-01-01' }).endDate).toBeDefined()
    expect(eventErrors({ ...f, lift: '0' }).lift).toBeDefined()
    expect(eventErrors({ ...f, prepDays: '1.5' }).prepDays).toBeDefined()
    expect(formDeadlineWords(f)).toBe('Wed 16 Dec 2026 = start − prep days')
    expect(eventBody(f, ev())).toMatchObject({ expectedLift: 1.8, prepLeadTimeDays: 75, channel: null, marketplace: 'IT', expectedUpdatedAt: '2026-12-10T10:00:00Z' })
    expect('expectedUpdatedAt' in eventBody(f)).toBe(false)
  })

  it('a what-if for some brands: the form keeps them, clears them, and a brand that no product has any more is not lost', () => {
    const saved = scen({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 40, brandFilter: ['GALE', ''] } }), form = formOf(saved)
    expect(form.brands).toEqual(['GALE', ''])
    expect(patchBody(form, saved).params).toMatchObject({ brandFilter: ['GALE', ''], skuFilter: null })
    expect(patchBody({ ...form, brands: [] }, saved).params).toMatchObject({ brandFilter: null })
    expect(createBody({ ...emptyForm(), name: 'x', upliftPct: '40', brands: ['GALE'] }).params).toEqual({ upliftPct: 40, brandFilter: ['GALE'] })
    expect(createBody({ ...emptyForm(), name: 'x', upliftPct: '40' }).params).toEqual({ upliftPct: 40 })
    expect(brandOptions([{ name: 'ALPINE', skus: 3 }, { name: '', skus: 2 }], ['GALE', ''])).toEqual([{ value: 'ALPINE', label: 'ALPINE (3)' }, { value: '', label: 'No brand (2)' }, { value: 'GALE', label: 'GALE (0)' }])
    expect([brandWords([]), brandWords(undefined), brandWords([''])]).toEqual([null, null, 'No brand'])
  })
})
