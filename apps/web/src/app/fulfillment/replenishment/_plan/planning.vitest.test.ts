/** What-if › Week by week and 12-month plan, Cash flow › "If …" and Open-to-buy, "Ask an admin": the words and the sums of the pages. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/design-system/grid', () => ({ csvFileName: (n: string) => n, downloadCsv: () => {} }))

import { askHeld, askWords, names } from './askModel'
import { ifPoints, ifRows, ifWords, pair, pairOrDash, paymentPairs, weekRows, weeksCsv as cashCsv, type CashBucket, type CashProjection } from './cashFlowModel'
import { ScenarioWeeksCard } from './ScenarioWeeksCard'
import { both, madeWords, pastForecast, totals, weekLines, weeksCsv, weeksOf, weeksVerdict, type ScenarioWeeks } from './weeksModel'
import {
  budgetBody, budgetCsv, budgetErrors, budgetForm, budgetMissing, budgetRows, budgetVerdict, costMissing, costWords, leftWords, lineRisk, madeFrom, monthWords, parseBudget, planVerdict, sameForAll, yearCsv, type PlanMonth, type YearPlan,
} from './yearPlanModel'

const made = { forecastUntil: '2027-03-28', trend: { factor: 1.084, known: true }, noYear: 0 }
const side = (stock: number, newOrder = 0, soldOut = 0) => ({ stock, newOrder, openOrders: 0, soldOut })
const weeks = (over: Partial<ScenarioWeeks> = {}): ScenarioWeeks => ({
  weeks: [
    { weekStart: '2026-12-28', base: side(1204), scenario: side(1204), baselineCostCents: 0, scenarioCostCents: 0 },
    { weekStart: '2027-01-04', base: side(900, 336), scenario: side(700, 300, 2), baselineCostCents: 1_159_200, scenarioCostCents: 1_100_000 },
  ],
  later: { base: 0, scenario: 84, baselineCostCents: 0, scenarioCostCents: 224_800 }, skus: 6, made, ...over,
})
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()

describe('What-if › Week by week', () => {
  it("🔴 today's plan → the what-if in each cell, once when they are the same; what comes later has its row, and all together is the result", () => {
    expect(weekLines(weeks()).map(r => [r.week, r.stock, r.goods, r.soldOut, r.pay])).toEqual([
      ['Mon 28 Dec', '1,204', '—', '—', '—'], ['Mon 4 Jan', '900 → 700', '336 → 300', '0 → 2', '€11,592 → €11,000'],
      ['Later', '', '0 → 84', '', '€0 → €2,248'], ['Together', '', '336 → 384', '', '€11,592 → €13,248'],
    ])
    expect(totals(weeks())).toEqual({ base: 336, scenario: 384, baselineCostCents: 1_159_200, scenarioCostCents: 1_324_800 })
    expect(weekLines(weeks({ later: { base: 0, scenario: 0, baselineCostCents: 0, scenarioCostCents: 0 } })).map(r => r.id)).toEqual(['2026-12-28', '2027-01-04', 'all'])
    expect([both(3, 3), both(1200, 5)]).toEqual(['3', '1,200 → 5'])
  })
  it('a person who may not see costs reads "Hidden", also in the file', () => {
    const w = weeks()
    const blind = { ...w, weeks: w.weeks.map(({ baselineCostCents: _a, scenarioCostCents: _b, ...x }) => x), later: { base: 0, scenario: 84 } }
    expect(weekLines(blind).map(r => r.pay)).toEqual(['Hidden', 'Hidden', 'Hidden', 'Hidden'])
    expect(weeksCsv(blind).split('\n').slice(1).every(l => l.endsWith('Hidden,Hidden'))).toBe(true)
    expect(weeksCsv(w).split('\n').at(-1)).toBe('Together,,,336,384,,,11592,13248')
    const html = words(renderToStaticMarkup(createElement(ScenarioWeeksCard, { name: 'Delay', weeks: blind, narrow: false, heldReason: null, onRun: () => {} })))
    expect(html).not.toContain('€')
    expect(html).not.toContain('Money to pay')
  })
  it('says from when more is sold out, and how the weeks after the forecast were made', () => {
    expect(weeksVerdict(weeks())).toBe("From the week of 4 Jan more is sold out than in today's plan: 2 SKUs, not 0.")
    expect(weeksVerdict(weeks({ weeks: [weeks().weeks[0]] }))).toBe('Nothing is sold out in these weeks.')
    expect(madeWords(made)).toBe('Until 28 Mar 2027: the sales forecast. After it: the sales of the same month last year × 1.08, the trend of the last 90 days.')
    expect(madeWords({ forecastUntil: null, trend: { factor: 1, known: false }, noYear: 3 })).toBe('There is no sales forecast yet. The next 90 days: the speed of today. After them: the sales of the same month last year, without a trend: a year before there are too few sales to say one. 3 SKUs have no year of sales yet: there the speed of today goes on.')
    expect([pastForecast('2027-03-28', made), pastForecast('2027-03-29', made)]).toEqual([false, true])
  })
  it('a run from before has no weeks: the card says "run it again"', () => {
    expect(weeksOf({ summary: { recsAffected: 0, totalUnitsDelta: 0, stockoutCount: 0 }, recommendations: [], warnings: [] })).toBeNull()
    expect(words(renderToStaticMarkup(createElement(ScenarioWeeksCard, { name: 'Delay', weeks: null, narrow: false, heldReason: null, onRun: () => {} })))).toContain('This run has no weeks yet It was made before Nexus counted them.')
  })
})

const month = (over: Partial<PlanMonth> = {}): PlanMonth => ({
  month: '2027-03', made: { forecast: 0, 'last-year': 100, today: 0 }, toOrder: { units: 120, skus: 3, totalCostCents: 900_000, costNotKnown: 0 }, state: 'ACHIEVABLE', reasons: [], lines: [], moreLines: 0,
  budget: null, ordered: { valueCents: 0, orders: 0 }, drafts: { valueCents: 0, orders: 0 }, left: null, ...over,
})
const plan = (months: PlanMonth[], over: Partial<YearPlan> = {}): YearPlan => ({ ...made, today: '2026-12-28', scenario: null, gone: false, skus: 9, months, notConverted: 0, ...over })

describe('What-if › 12-month plan', () => {
  it('the words of a month', () => {
    expect([monthWords('2027-03'), monthWords('2027-03', true)]).toEqual(['March 2027', 'Mar 2027'])
    expect([madeFrom({ forecast: 100, 'last-year': 0, today: 0 }), madeFrom({ forecast: 40, 'last-year': 48, today: 12 }), madeFrom({ forecast: 0, 'last-year': 0, today: 100 })]).toEqual(['Forecast', "Forecast and last year, 12 % at today's speed", "Today's speed"])
    const o = month().toOrder
    expect([costWords(o), costWords({ ...o, costNotKnown: 3 }), costWords({ ...o, totalCostCents: undefined }), costWords({ ...o, skus: 0 })]).toEqual(['€9,000', 'Not known', 'Hidden', '—'])
    expect([costMissing(o), costMissing({ ...o, costNotKnown: 1 }), costMissing({ ...o, costNotKnown: 3 })]).toEqual([null, 'without 1 SKU of no known cost', null])
    expect(lineRisk({ productId: 'p', sku: 'A', supplierName: null, units: 1, orderOn: '', comesOn: '', risks: ['LEAD_TIME', 'CLOSED'], daysOut: 1 })).toBe('Sold out for 1 day before the goods come. Supplier closed while they are made')
  })
  it('the head says which months are at risk; the file holds the page', () => {
    const risk = month({ month: '2027-01', state: 'AT_RISK', reasons: [{ kind: 'LEAD_TIME', skus: 2, words: 'Lead time too short: 2 SKUs are sold out before the goods can come.' }] })
    expect(planVerdict(plan([risk, month()]))).toBe('1 month is at risk: Jan 2027.')
    expect(planVerdict(plan([month()]))).toBe('Every month is achievable.')
    expect(planVerdict(plan([month({ toOrder: { units: 0, skus: 0, totalCostCents: 0, costNotKnown: 0 }, state: 'NOTHING' })]))).toBe('Nothing to order in the next 12 months.')
    expect(yearCsv(plan([risk])).split('\n')[1]).toBe('2027-01,At risk,120,3,9000,0,Last year,Lead time too short: 2 SKUs are sold out before the goods can come.')
  })
})

describe('Cash flow › Open-to-buy', () => {
  const p = plan([
    month({ month: '2026-12', budget: { amountCents: 2_000_000 }, ordered: { valueCents: 800_000, orders: 2 }, drafts: { valueCents: 500_000, orders: 1 }, left: { cents: -200_000 } }),
    month({ month: '2027-01', budget: { amountCents: 1_000_000 }, left: { cents: 100_000 }, toOrder: { units: 5, skus: 2, totalCostCents: 900_000, costNotKnown: 1 } }), month({ month: '2027-02' }),
  ], { notConverted: 2 })
  const rows = budgetRows(p)!
  it('budget − ordered − drafts − planned = left; over it is said, and that orders still go out', () => {
    expect(rows.map(r => [r.state, leftWords(r)])).toEqual([['over', '€2,000 over'], ['ok', '€1,000 left'], ['none', '—']])
    expect(budgetVerdict(rows)).toBe('Over the budget: Dec 2026. Orders still go out.')
    expect(budgetVerdict([rows[2]])).toContain('No budget yet.')
    expect(budgetMissing(p, rows)).toBe('Not in these sums: 2 orders of this month in a currency without a rate, and up to 1 SKU a month without a cost.')
    expect(budgetCsv(rows).split('\n')[1]).toBe('2026-12,20000,8000,5000,9000,-2000,Over the budget')
  })
  it('🔴 no budgets in the answer: this person may not see costs, so there is no card', () => {
    expect(budgetRows(plan([(({ budget: _b, left: _l, ordered: _o, drafts: _d, ...m }) => m)(month())]))).toBeNull()
  })
  it('the form: whole euros, "Same for all months", and only what changed is sent, with the number it started from', () => {
    const form = budgetForm(rows)
    expect(form).toEqual({ '2026-12': '20,000', '2027-01': '10,000', '2027-02': '' })
    expect(budgetBody(form, rows).months).toEqual([])
    expect(budgetBody({ ...form, '2027-01': '', '2027-02': '€ 7.500' }, rows).months).toEqual([{ month: '2027-01', amountCents: null, was: 1_000_000 }, { month: '2027-02', amountCents: 750_000, was: null }])
    expect(sameForAll({ ...form, '2026-12': '5000' }, rows)).toEqual({ '2026-12': '5000', '2027-01': '5000', '2027-02': '5000' })
    expect([parseBudget('12,5').error, parseBudget('-3').error, parseBudget('20,000,001').error, parseBudget('0').cents]).toEqual(['Whole euros, like 20,000.', 'Whole euros, like 20,000.', 'At most 20,000,000.', 0])
    expect(budgetErrors({ a: '1', b: 'x' })).toEqual({ b: 'Whole euros, like 20,000.' })
  })
})

describe('Cash flow › "If …"', () => {
  const bucket = (weekStart: string, items: CashBucket['items']): CashBucket => ({ weekStart, outflowCents: 0, inflowCents: 0, netCents: 0, overdueCents: 0, startingBalanceCents: 0, endingBalanceCents: 0, health: 'OK', items })
  const po = (day: string) => ({ kind: 'PO_DUE' as const, label: 'PO-1 · Factory (30d)', cents: -100_000, refId: 'po1', payableDate: day })
  const rec = (sku: string, cents: number) => ({ kind: 'REC_DUE' as const, label: `${sku} · 5u · Factory`, cents, refId: sku, payableDate: '2027-01-05' })
  const sales = (day: string) => ({ kind: 'SALES_FORECAST' as const, label: 'Sales', cents: 50_000, payableDate: day })
  const p: CashProjection = {
    cashOnHandCents: 300_000, dailyRevenueCents: 0, openPoCount: 1, speculativeRecCount: 1, overdueCents: 0,
    buckets: [bucket('2026-12-28', [po('2026-12-30'), sales('2026-12-28')]), bucket('2027-01-04', [rec('A', -80_000), rec('B', -5_000), sales('2027-01-04')])],
    scenario: { id: 's1', name: 'Delay', kind: 'LEAD_TIME_DISRUPTION', ordersChanged: 1, openOrdersLater: 1, salesChanged: false, costNotKnown: 0, buckets: [bucket('2026-12-28', [sales('2026-12-28')]), bucket('2027-01-04', [po('2027-01-06'), rec('A', -200_000), rec('B', -5_000), sales('2027-01-04')])] },
  }
  const rows = weekRows(p), other = ifRows(p)!
  it("🔴 the same sums for both; today's rows are the ones without a what-if", () => {
    expect(rows).toEqual(weekRows({ ...p, scenario: undefined }))
    expect(ifRows({ ...p, scenario: undefined })).toBeNull()
    expect(rows.map(r => [r.outCents, r.balanceCents])).toEqual([[100_000, 250_000], [85_000, 215_000]])
    expect(other.map(r => [r.outCents, r.balanceCents])).toEqual([[0, 350_000], [305_000, 95_000]])
    expect(ifWords(p.scenario!, rows, other, 300_000)).toBe('1 planned order changes, 1 open order comes and is paid later. Money out: €1,850 → €3,050. Lowest balance: €2,150 → €950 (week of 4 Jan).')
    expect(ifWords(p.scenario!, rows, other, 300_000, true)).toBe('Money out: €1,850 → €3,050. Lowest balance: €2,150 → €950 (week of 4 Jan).')
    expect(ifWords({ ...p.scenario!, ordersChanged: 0, openOrdersLater: 0 }, rows, rows, null)).toBe('It changes nothing that you pay or get in these weeks.')
    expect(ifPoints(rows, other, 'balance')).toEqual([{ week: '28 Dec', today: 2_500, whatIf: 3_500 }, { week: '4 Jan', today: 2_150, whatIf: 950 }])
  })
  it('the payments of a week side by side: one that moved away has a dash', () => {
    expect(paymentPairs(rows[0], other[0]).map(x => [x.payment.what, x.todayCents, x.ifCents])).toEqual([['PO-1 · Factory', 100_000, null]])
    expect(paymentPairs(rows[1], other[1]).map(x => [x.payment.what.split(' ')[0], x.todayCents, x.ifCents])).toEqual([['A', 80_000, 200_000], ['B', 5_000, 5_000], ['PO-1', null, 100_000]])
  })
  it('a cell and the file: both numbers only where they differ; without a what-if the file is as before', () => {
    expect([pair(100, undefined), pair(100, 100), pair(100_000, 200_000), pair(null, null)]).toEqual(['€1', '€1', '€1,000 → €2,000', '—'])
    expect([pairOrDash(0, undefined), pairOrDash(0, 0), pairOrDash(0, 1_460_000), pairOrDash(500, undefined)]).toEqual(['—', '—', '€0 → €14,600', '€5'])
    const plain = cashCsv(rows).split('\n')
    expect(plain[0].split(',')).toHaveLength(7)
    const lines = cashCsv(rows, { name: 'Delay', byWeek: new Map(other.map(r => [r.id, r])) }).split('\n')
    expect(lines[0]).toContain('If Delay: Balance at week end (EUR)')
    expect(lines[2]).toBe('2027-01-04,0,850,0,500,2150,OK,1000,2050,0,500,950,OK')
  })
})

describe('"Ask an admin"', () => {
  const sc = { name: 'Delay' }, now = new Date('2026-12-28T10:00:00Z')
  it('says who gets it, and that it was sent; it waits when nothing can be sent', () => {
    expect([names(['A']), names(['A', 'B']), names(['A', 'B', 'C']), names(['A', 'B', 'C', 'D'])]).toEqual(['A', 'A and B', 'A, B and C', 'A, B and 2 more'])
    expect(askWords(sc, { askedAt: null, who: ['Anna'] })).toBe('"Ask an admin" sends "Delay" to Anna, into their bell.')
    expect(askWords(sc, { askedAt: '2026-12-28T08:30:00Z', who: ['Anna'] }, now)).toBe('Today 09:30 you sent "Delay" to Anna.')
    expect([askHeld(null, null, false), askHeld(sc, null, false), askHeld(sc, { askedAt: null, who: [] }, false), askHeld(sc, { askedAt: 'x', who: ['Anna'] }, false), askHeld(sc, { askedAt: null, who: ['Anna'] }, true), askHeld(sc, { askedAt: null, who: ['Anna'] }, false)])
      .toEqual(['There is no scenario to send', 'Reading who may order…', 'Nobody else in this business may make orders', 'Sent already: they have it in their bell', 'Sending…', null])
  })
})
