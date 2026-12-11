/**
 * Outbound › Analytics (U13) — the words and the maths of the page: the window switch, the five tiles (p95 · p99, late
 * rate, cost words, coverage), the trend bars and the server's cost check in the board's words.
 */
import { describe, expect, it } from 'vitest'
import {
  EXPORT_HELD, analyticsUrl, carrierWords, costInsight, dayWords, daysQuery, eurWords, hoursWords,
  parseDays, percentWords, readFailedWords, tilesFor, trendView, wholeEurWords, windowOptions, windowWords,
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

  it('says the tiles\' window as the server counts it: the last N × 24 h before the read', () => {
    expect(dayWords('2026-11-10')).toBe('Tue 10 Nov')
    expect(dayWords('2026-12-09', true)).toBe('Wed 9 Dec 2026')
    const readAt = Date.UTC(2026, 11, 9, 14, 30)
    expect(windowWords(readAt, 30)).toBe('Mon 9 Nov – Wed 9 Dec 2026 · last 30 × 24 h · shipped shipments only')
    expect(windowWords(readAt, 7)).toBe('Wed 2 Dec – Wed 9 Dec 2026 · last 7 × 24 h · shipped shipments only')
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
    const nothing = answer({ totals: { shipped: 0, totalCostCents: 0, avgCostCents: null }, timeToShipHours: { median: null, p95: null, p99: null, count: 0 } })
    expect(tilesFor(nothing, 7)[1]).toMatchObject({ value: '—', hint: 'Nothing shipped in this window' })
    expect([cost.value, cost.hint, cost.estimated]).toEqual(['—', 'No shipment carries a cost', false])
    expect([cover.value, cover.hint]).toEqual(['0.0%', '0 of 4 carry a label cost'])
  })

  it('the shipped count says its window', () => {
    expect(tilesFor(answer({ totals: { shipped: 1234, totalCostCents: 0, avgCostCents: null } }), 90)[0])
      .toMatchObject({ value: '1,234', hint: 'in the last 90 days' })
  })
})

describe('the trend', () => {
  it('names each day by its (UTC) date, never "Today"; the card says the bars\' own total and dates', () => {
    const view = trendView(answer())
    expect(view.days).toEqual([
      { id: '2026-12-07', value: 3, label: 'Mon 7 Dec: 3 shipped' },
      { id: '2026-12-08', value: 21, label: 'Tue 8 Dec: 21 shipped' },
      { id: '2026-12-09', value: 0, label: 'Wed 9 Dec: 0 shipped' },
    ])
    // 24 on the bars, not the tile's 412 (the bars are calendar days, the tile the last N × 24 h).
    expect(view.sub).toBe('24 shipped Mon 7 Dec – Wed 9 Dec (UTC days) · busiest day 21')
    expect(view.label).toBe('Shipments per day, 24 shipped Mon 7 Dec – Wed 9 Dec (UTC days) · busiest day 21')
    expect([view.start, view.end]).toEqual(['Mon 7 Dec', 'Wed 9 Dec'])
  })

  it('an empty trend says so without dates', () => {
    const view = trendView(answer({ trend: [] }))
    expect([view.days, view.sub, view.start, view.end]).toEqual([[], '0 shipped · busiest day 0', '', ''])
  })
})

describe('the cost check', () => {
  it('words the server\'s biggest cost insight as drawn, with the carriers\' own averages', () => {
    expect(costInsight(answer())).toEqual({
      tone: 'warning',
      title: 'Cost check',
      text: 'Sendcloud costs €1.43 more per shipment than Amazon Buy Shipping on average. Moving its 248 shipments would save about €355 a month at this volume.',
      note: "From the server's cost check. Buy Shipping only prints labels for Amazon orders, and the Sendcloud side is an estimate.",
    })
  })

  it('no cost insight from the server, no banner (a reliability insight alone is not drawn)', () => {
    const a = answer()
    expect(costInsight({ ...a, insights: a.insights.filter((i) => i.kind !== 'cost') })).toBeNull()
  })

  it('no banner when the insight\'s carrier, a second able carrier or an average is missing', () => {
    const a = answer()
    // The insight names a carrier the read does not list.
    expect(costInsight({ ...a, insights: [{ kind: 'cost', severity: 'info', message: '', carrierCode: 'DHL', savingsCentsPerMonth: 5000 }] })).toBeNull()
    // No saving given.
    expect(costInsight({ ...a, insights: [{ kind: 'cost', severity: 'info', message: '', carrierCode: 'SENDCLOUD' }] })).toBeNull()
    // Only one carrier has 5 shipments with a cost: nothing to compare with.
    const few = a.byCarrier.map((c) => (c.carrierCode === 'AMAZON_BUY_SHIPPING' ? { ...c, costCount: 4 } : c))
    expect(costInsight({ ...a, byCarrier: few })).toBeNull()
    // The insight's carrier is itself the cheapest.
    const cheap = a.byCarrier.map((c) => (c.carrierCode === 'SENDCLOUD' ? { ...c, avgCostCents: 500 } : c))
    expect(costInsight({ ...a, byCarrier: cheap })).toBeNull()
    // The biggest saving wins when there are several.
    const two = [...a.insights, { kind: 'cost' as const, severity: 'info' as const, message: '', carrierCode: 'SENDCLOUD', savingsCentsPerMonth: 99900 }]
    expect(costInsight({ ...a, insights: two })?.text).toContain('save about €999 a month')
    // The server's severity sets the tone.
    const info = [{ kind: 'cost' as const, severity: 'info' as const, message: '', carrierCode: 'SENDCLOUD', savingsCentsPerMonth: 1200 }]
    expect(costInsight({ ...a, insights: info })?.tone).toBe('info')
    // No estimated carrier and no Buy Shipping: the plain note.
    const plain = a.byCarrier.map((c) => ({ ...c, estimated: false, carrierCode: c.carrierCode === 'AMAZON_BUY_SHIPPING' ? 'GLS' : c.carrierCode }))
    expect(costInsight({ ...a, byCarrier: plain })?.note).toBe("From the server's cost check.")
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
