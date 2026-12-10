/**
 * Outbound › Analytics (U13) — the words and the maths of the page: the window switch, the five tiles (p95 · p99, late
 * rate, cost words, coverage), the trend bars and the server's cost check in the board's words.
 */
import { describe, expect, it } from 'vitest'
import {
  EXPORT_HELD, TREND_TIP_IDLE, analyticsUrl, carrierWords, costInsight, dayAgoWords, dayWords, daysQuery, eurWords, hoursWords,
  moveBar, parseDays, percentWords, readFailedWords, tilesFor, trendTip, trendView, wholeEurWords, windowOptions, windowWords,
  type AnalyticsAnswer,
} from './analyticsModel'

/** The board's 30-day sample (O29Analytics), in the server's shape. */
function answer(over: Partial<AnalyticsAnswer> = {}): AnalyticsAnswer {
  return {
    windowDays: 30,
    totals: { shipped: 412, totalCostCents: 251283, avgCostCents: 684 },
    cost: { estimatedCostCents: 173600, estimated: true, coverage: { withCost: 367, total: 412 } },
    timeToShipHours: { median: 18.6, p95: 41.2, p99: 63.5, count: 412 },
    sla: { onTime: 389, late: 23, lateRate: 23 / 412 },
    byCarrier: [
      { carrierCode: 'SENDCLOUD', count: 248, costCount: 236, totalCostCents: 173600, avgCostCents: 736, lateCount: 17, lateRate: 17 / 248, estimated: true },
      { carrierCode: 'AMAZON_BUY_SHIPPING', count: 131, costCount: 131, totalCostCents: 77683, avgCostCents: 593, lateCount: 4, lateRate: 4 / 131, estimated: false },
      { carrierCode: 'MANUAL', count: 33, costCount: 0, totalCostCents: 0, avgCostCents: null, lateCount: 2, lateRate: 2 / 33, estimated: false },
    ],
    trend: [
      { date: '2026-12-07', ships: 3 },
      { date: '2026-12-08', ships: 21 },
      { date: '2026-12-09', ships: 0 },
    ],
    insights: [
      { kind: 'reliability', severity: 'warning', message: 'MANUAL is running 6% late', carrierCode: 'MANUAL' },
      { kind: 'cost', severity: 'warning', message: 'Switch SENDCLOUD → AMAZON_BUY_SHIPPING …', carrierCode: 'SENDCLOUD', savingsCentsPerMonth: 35464 },
    ],
    ...over,
  }
}

describe('the window switch', () => {
  it('reads 7, 30 or 90 from the address; anything else is 30', () => {
    expect(parseDays('7')).toBe(7)
    expect(parseDays('90')).toBe(90)
    expect(parseDays('30')).toBe(30)
    for (const odd of [null, undefined, '', '14', 'abc', '365', '-7']) expect(parseDays(odd)).toBe(30)
  })

  it('names the options as drawn and writes the address and the read', () => {
    expect(windowOptions()).toEqual([
      { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' },
    ])
    expect(daysQuery(30)).toBe('')
    expect(daysQuery(7)).toBe('?days=7')
    expect(daysQuery(90)).toBe('?days=90')
    expect(analyticsUrl(30)).toBe('/api/fulfillment/outbound/analytics?days=30')
  })

  it('says the window from the trend\'s first to last day', () => {
    expect(dayWords('2026-11-10')).toBe('Tue 10 Nov')
    expect(dayWords('2026-12-09', true)).toBe('Wed 9 Dec 2026')
    expect(windowWords([{ date: '2026-11-10', ships: 1 }, { date: '2026-12-09', ships: 2 }]))
      .toBe('Tue 10 Nov – Wed 9 Dec 2026 · shipped shipments only')
    expect(windowWords([])).toBe('Shipped shipments only')
  })
})

describe('number words', () => {
  it('hours under 48 in hours, else in days; unknown is a dash', () => {
    expect(hoursWords(18.6)).toBe('18.6 h')
    expect(hoursWords(47.94)).toBe('47.9 h')
    expect(hoursWords(63.5)).toBe('2.6 d')
    expect(hoursWords(null)).toBe('—')
    expect(hoursWords(Number.NaN)).toBe('—')
  })

  it('percentages to one place; nothing to divide by is a dash', () => {
    expect(percentWords(23, 412)).toBe('5.6%')
    expect(percentWords(0, 5)).toBe('0.0%')
    expect(percentWords(3, 0)).toBe('—')
  })

  it('EUR cents in euros with thousands; whole euros for a saving', () => {
    expect(eurWords(173600)).toBe('€1,736.00')
    expect(eurWords(684)).toBe('€6.84')
    expect(eurWords(null)).toBe('—')
    expect(wholeEurWords(35464)).toBe('€355')
    expect(wholeEurWords(123456)).toBe('€1,235')
  })
})

describe('the tiles', () => {
  it('draws the five tiles in the board\'s order and words', () => {
    const tiles = tilesFor(answer(), 30)
    expect(tiles.map((t) => [t.label, t.value, t.hint])).toEqual([
      ['Shipped', '412', 'in the last 30 days'],
      ['Median time to ship', '18.6 h', 'p95 41.2 h · p99 2.6 d'],
      ['Late rate', '5.6%', '23 late of 412 (after the ship-by)'],
      ['Average label cost', '€6.84', '€2,512.83 in all'],
      ['Shipments with a cost', '89.1%', '367 of 412 carry a label cost'],
    ])
    expect(tiles.filter((t) => t.estimated).map((t) => t.label)).toEqual(['Average label cost'])
  })

  it('late rate counts only shipments with a ship-by, and turns hot above 4 %', () => {
    const some = tilesFor(answer({ sla: { onTime: 300, late: 12, lateRate: 12 / 312 } }), 7)[2]
    expect(some.value).toBe('3.8%')
    expect(some.hint).toBe('12 late of 312 (after the ship-by)')
    expect(some.hot).toBe(false)
    expect(tilesFor(answer(), 30)[2].hot).toBe(true)
    const none = tilesFor(answer({ sla: { onTime: 0, late: 0, lateRate: null } }), 30)[2]
    expect([none.value, none.hint, none.hot]).toEqual(['—', 'No shipped order has a ship-by', false])
  })

  it('no times, no costs: dashes with words, never a made-up zero', () => {
    const empty = answer({
      totals: { shipped: 4, totalCostCents: 0, avgCostCents: null },
      cost: { estimatedCostCents: 0, estimated: false, coverage: { withCost: 0, total: 4 } },
      timeToShipHours: { median: null, p95: null, p99: null, count: 0 },
    })
    const [, median, , cost, cover] = tilesFor(empty, 90)
    expect([median.value, median.hint]).toEqual(['—', 'No shipped order has a purchase date'])
    expect([cost.value, cost.hint, cost.estimated]).toEqual(['—', 'No shipment carries a cost', false])
    expect([cover.value, cover.hint]).toEqual(['0.0%', '0 of 4 carry a label cost'])
  })

  it('the shipped count says its window', () => {
    expect(tilesFor(answer({ totals: { shipped: 1234, totalCostCents: 0, avgCostCents: null } }), 90)[0])
      .toMatchObject({ value: '1,234', hint: 'in the last 90 days' })
  })
})

describe('the trend', () => {
  it('scales the bars to the busiest day, at least 2 %, and words each day back from today', () => {
    const view = trendView(answer())
    expect(view.bars.map((b) => b.height)).toEqual([14, 100, 2])
    expect(view.bars.map((b) => b.label)).toEqual(['2 days ago: 3 shipped', 'Yesterday: 21 shipped', 'Today: 0 shipped'])
    expect(view.sub).toBe('412 shipped · busiest day 21')
    expect(view.start).toBe('Mon 7 Dec')
    expect(dayAgoWords(0, 30)).toBe('29 days ago')
  })

  it('a quiet window still draws (no divide by zero)', () => {
    const view = trendView(answer({ trend: [{ date: '2026-12-09', ships: 0 }], totals: { shipped: 0, totalCostCents: 0, avgCostCents: null } }))
    expect(view.bars[0].height).toBe(2)
    expect(view.sub).toBe('0 shipped · busiest day 0')
  })

  it('the line under the chart names the day pointed at, else the hint', () => {
    const view = trendView(answer())
    expect(trendTip(view, null)).toBe(TREND_TIP_IDLE)
    expect(trendTip(view, 1)).toBe('Yesterday: 21 shipped')
    expect(trendTip(view, 9)).toBe(TREND_TIP_IDLE)
  })

  it('arrows move a day, Home / End go to the ends, other keys are not ours', () => {
    expect(moveBar(5, 'ArrowLeft', 30)).toBe(4)
    expect(moveBar(0, 'ArrowLeft', 30)).toBe(0)
    expect(moveBar(29, 'ArrowRight', 30)).toBe(29)
    expect(moveBar(5, 'Home', 30)).toBe(0)
    expect(moveBar(5, 'End', 30)).toBe(29)
    expect(moveBar(5, 'Enter', 30)).toBeNull()
    expect(moveBar(0, 'End', 0)).toBeNull()
  })
})

describe('the cost check', () => {
  it('words the server\'s biggest cost insight as drawn, with the carriers\' own averages', () => {
    expect(costInsight(answer())).toEqual({
      title: 'Cost check',
      text: 'Sendcloud costs €1.43 more per shipment than Amazon Buy Shipping on average. Moving its 248 shipments would save about €355 a month at this volume.',
      note: "From the server's cost check. Buy Shipping only prints labels for Amazon orders, and the Sendcloud side is an estimate.",
    })
  })

  it('no cost insight from the server, no banner (a reliability insight alone is not drawn)', () => {
    const a = answer()
    expect(costInsight({ ...a, insights: a.insights.filter((i) => i.kind !== 'cost') })).toBeNull()
  })

  it('names carriers in words; an unknown code stays as sent', () => {
    expect(carrierWords('AMAZON_BUY_SHIPPING')).toBe('Amazon Buy Shipping')
    expect(carrierWords('MANUAL')).toBe('Manual carrier')
    expect(carrierWords('DHL')).toBe('DHL')
  })
})

describe('held controls and failures', () => {
  it('Export CSV is held with its reason', () => {
    expect(EXPORT_HELD).toBe('Coming later: the analytics read has no CSV export yet.')
  })

  it('a refused read names the permission; any other keeps the server\'s words', () => {
    expect(readFailedWords(403, 'Forbidden')).toBe('You need the Manage outbound permission to see outbound analytics.')
    expect(readFailedWords(500, 'db down')).toBe('db down')
    expect(readFailedWords(502, null)).toBe('Nexus answered 502.')
  })
})
