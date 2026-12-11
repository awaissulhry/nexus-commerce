/**
 * Outbound › Analytics (U13) — the words and the maths of the page: the window switch, the five tiles (p95 · p99, late
 * rate, cost words, coverage), the trend bars and the server's cost check in the board's words.
 */
import { describe, expect, it } from 'vitest'
import {
  EMPTY, EXPORT_HELD, analyticsUrl, busiestFirst, carrierRows, carrierWords, channelWords, costInsight, costView, countNoun, dayWords,
  daysQuery, hoursWords, lateHot, minutesWords, onTimeView, packerRows, parseDays, percentWords, rateWords,
  readFailedWords, shareBar, sourceWords, tilesFor, trendView, windowOptions, windowWords,
  type AnalyticsAnswer,
} from './analyticsModel'
import { centsWords } from '../../_lib/money'

/** The board's 30-day sample (O29Analytics), in the server's shape. */
function answer(over: Partial<AnalyticsAnswer> = {}): AnalyticsAnswer {
  return {
    windowDays: 30,
    totals: { shipped: 412, totalCostCents: 251283, avgCostCents: 684 },
    cost: {
      bySource: [
        { source: 'BUY_SHIPPING_QUOTE', count: 131, totalCostCents: 77683, estimated: false },
        { source: 'SENDCLOUD_ESTIMATE', count: 236, totalCostCents: 173600, estimated: true },
      ],
      estimatedCostCents: 173600, estimated: true, coverage: { withCost: 367, total: 412 },
    },
    timeToShipHours: { median: 18.6, p95: 41.2, p99: 63.5, count: 412 },
    sla: { onTime: 389, late: 23, lateRate: 23 / 412 },
    byCarrier: [
      { carrierCode: 'SENDCLOUD', count: 248, costCount: 236, totalCostCents: 173600, avgCostCents: 736, lateCount: 17, onTimeCount: 229, lateRate: 17 / 246, estimated: true },
      { carrierCode: 'AMAZON_BUY_SHIPPING', count: 131, costCount: 131, totalCostCents: 77683, avgCostCents: 593, lateCount: 4, onTimeCount: 125, lateRate: 4 / 129, estimated: false },
      { carrierCode: 'MANUAL', count: 33, costCount: 0, totalCostCents: 0, avgCostCents: null, lateCount: 0, onTimeCount: 0, lateRate: null, estimated: false },
    ],
    byChannelSLA: [
      { channel: 'EBAY', count: 112, lateCount: 9, onTimeCount: 100, lateRate: 9 / 109, avgTimeToShipHours: 22.8 },
      { channel: 'AMAZON', count: 208, lateCount: 7, onTimeCount: 201, lateRate: 7 / 208, avgTimeToShipHours: 14.2 },
      { channel: 'SHOPIFY', count: 71, lateCount: 0, onTimeCount: 0, lateRate: null, avgTimeToShipHours: null },
    ],
    byMarketplaceSLA: [
      { channel: 'AMAZON', marketplace: 'IT', count: 150, lateCount: 3, onTimeCount: 147, lateRate: 3 / 150 },
      { channel: 'AMAZON', marketplace: null, count: 58, lateCount: 4, onTimeCount: 54, lateRate: 4 / 58 },
      { channel: 'EBAY', marketplace: 'IT', count: 112, lateCount: 9, onTimeCount: 100, lateRate: 9 / 109 },
      { channel: 'SHOPIFY', marketplace: null, count: 71, lateCount: 0, onTimeCount: 0, lateRate: null },
    ],
    byPicker: [
      { operator: 'u1', displayName: 'Sara M.', known: true, hidden: false, count: 231, medianCycleMinutes: 11, samples: 198 },
      { operator: 'magazzino2', displayName: null, known: false, hidden: false, count: 17, medianCycleMinutes: 130, samples: 9 },
      { operator: 'u2', displayName: 'Luca R.', known: true, hidden: false, count: 164, medianCycleMinutes: null, samples: 0 },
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
    expect(centsWords(173600)).toBe('€1,736.00')
    expect(centsWords(684)).toBe('€6.84')
    expect(centsWords(null)).toBe('—')
    expect(centsWords(35464, 'EUR', { decimals: 'whole' })).toBe('€355')
    expect(centsWords(123456, 'EUR', { decimals: 'whole' })).toBe('€1,235')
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
      cost: { bySource: [], estimatedCostCents: 0, estimated: false, coverage: { withCost: 0, total: 4 } },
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

describe('tables: shared words', () => {
  it('rates, the 4 % line, share bars and the busiest-first order', () => {
    expect(rateWords(0.0412)).toBe('4.1%')
    expect(rateWords(null)).toBe('—')
    expect(rateWords(Number.NaN)).toBe('—')
    expect(lateHot(0.041)).toBe(true)
    expect(lateHot(0.04)).toBe(false)
    expect(lateHot(null)).toBe(false)
    expect(shareBar(1, 4)).toBe(25)
    expect(shareBar(5, 4)).toBe(100)
    expect(shareBar(1, 0)).toBeNull()
    const rows = [{ k: 'b', c: 2 }, { k: 'a', c: 2 }, { k: 'z', c: 9 }]
    expect(busiestFirst(rows, (r) => r.c, (r) => r.k).map((r) => r.k)).toEqual(['z', 'a', 'b'])
    expect(rows.map((r) => r.k)).toEqual(['b', 'a', 'z'])
  })

  it('names channels, sources and minutes; unknown codes stay as they are', () => {
    expect(channelWords('EBAY')).toBe('eBay')
    expect(channelWords('TIKTOK')).toBe('TIKTOK')
    expect(sourceWords('SENDCLOUD_ESTIMATE').word).toBe('Sendcloud method price')
    expect(sourceWords('UNKNOWN').word).toBe('Source not recorded')
    expect(sourceWords('NEW_THING').word).toBe('NEW_THING')
    expect(minutesWords(11.4)).toBe('11 min')
    expect(minutesWords(130)).toBe('2.2 h')
    expect(minutesWords(null)).toBe('—')
  })
})

describe('Label cost by source', () => {
  it('the server\'s sources, dearest first, with their share of all the cost', () => {
    const v = costView(answer())
    expect(v.rows.map((r) => r.word)).toEqual(['Sendcloud method price', 'Amazon Buy Shipping quote'])
    expect(v.rows[0]).toMatchObject({ estimated: true, count: '236', cost: '€1,736.00', share: '69.1%' })
    expect(v.rows[0].bar).toBeCloseTo(69.08, 1)
    expect(v.sub).toBe('€2,512.83 in all · €1,736.00 estimated')
  })

  it('coverage, why some have none (from the carriers), and what is estimated', () => {
    const v = costView(answer())
    expect(v.coverage).toBe('367 of 412 shipped shipments carry a cost (89.1%)')
    expect(v.coverageWhy).toBe('45 have none (Sendcloud 12, Manual carrier 33). They are left out of the average.')
    expect(v.estimate).toBe('€1,736.00 of €2,512.83 (69.1%) is estimated.')
    expect(v.noCost).toBe('45 shipped shipments have no cost and are left out of the average.')
  })

  it('one is one: "1 shipment", "1 has none", "1 shipped shipment has no cost" (audit: "1 shipments")', () => {
    expect(countNoun(1, 'shipment')).toBe('1 shipment')
    expect(countNoun(6, 'shipment')).toBe('6 shipments')
    expect(countNoun(1234, 'shipment')).toBe('1,234 shipments')
    // After R12: 6 Sendcloud method prices, 1 Buy Shipping quote, 1 manual label with no cost stored.
    const v = costView(answer({
      totals: { shipped: 8, totalCostCents: 5812, avgCostCents: 830 },
      cost: {
        bySource: [
          { source: 'SENDCLOUD_ESTIMATE', count: 6, totalCostCents: 4912, estimated: true },
          { source: 'BUY_SHIPPING_QUOTE', count: 1, totalCostCents: 900, estimated: false },
        ],
        estimatedCostCents: 4912, estimated: true, coverage: { withCost: 7, total: 8 },
      },
      byCarrier: [
        { carrierCode: 'SENDCLOUD', count: 6, costCount: 6, totalCostCents: 4912, avgCostCents: 819, lateCount: 0, onTimeCount: 6, lateRate: 0, estimated: true },
        { carrierCode: 'AMAZON_BUY_SHIPPING', count: 1, costCount: 1, totalCostCents: 900, avgCostCents: 900, lateCount: 0, onTimeCount: 1, lateRate: 0, estimated: false },
        { carrierCode: 'MANUAL', count: 1, costCount: 0, totalCostCents: 0, avgCostCents: null, lateCount: 0, onTimeCount: 1, lateRate: 0, estimated: false },
      ],
    }))
    expect(v.rows.map((r) => r.countWords)).toEqual(['6 shipments', '1 shipment'])
    expect(v.coverage).toBe('7 of 8 shipped shipments carry a cost (87.5%)')
    expect(v.coverageWhy).toBe('1 has none (Manual carrier 1). It is left out of the average.')
    expect(v.noCost).toBe('1 shipped shipment has no cost and is left out of the average.')
  })

  it('empty: nothing shipped, nothing estimated, every shipment with a cost', () => {
    const none = costView(answer({
      totals: { shipped: 0, totalCostCents: 0, avgCostCents: null },
      cost: { bySource: [], estimatedCostCents: 0, estimated: false, coverage: { withCost: 0, total: 0 } },
      byCarrier: [],
    }))
    expect(none.rows).toEqual([])
    expect(none.coverage).toBe('Nothing shipped in this window')
    expect(none.coverageBar).toBeNull()
    expect(none.coverageWhy).toBeNull()
    expect(none.estimate).toBeNull()
    expect(none.noCost).toBeNull()
    const all = costView(answer({ cost: { bySource: [], estimatedCostCents: 0, estimated: false, coverage: { withCost: 5, total: 5 } } }))
    expect(all.coverageWhy).toBeNull()
  })
})

describe('Carriers', () => {
  it('the server\'s averages and late rates; a carrier with no cost says so', () => {
    const rows = carrierRows(answer())
    expect(rows.map((r) => r.name)).toEqual(['Sendcloud', 'Amazon Buy Shipping', 'Manual carrier'])
    expect(rows[0]).toMatchObject({ estimated: true, count: '248', avg: '€7.36', total: '€1,736.00', late: '6.9%', hot: true })
    expect(rows[1]).toMatchObject({ avg: '€5.93', late: '3.1%', hot: false })
    expect(rows[2]).toMatchObject({ avg: '—', total: 'No cost stored', late: '—', hot: false })
    expect(carrierRows(answer({ byCarrier: [] }))).toEqual([])
    expect(EMPTY.carriers).toBe('Nothing shipped in this window.')
    // A sentence a person reads (audit: "No shipped parcel names who packed it" was not one).
    expect(EMPTY.packed).toBe('No packer is stored for the parcels shipped in this window.')
  })
})

describe('On time', () => {
  it('by channel: busiest first, share of all shipped, the server\'s late rate, unknown as —', () => {
    const v = onTimeView(answer())
    expect(v.sub).toBe('412 shipped · 23 late')
    expect(v.channels.map((c) => c.name)).toEqual(['Amazon', 'eBay', 'Shopify'])
    expect(v.channels[0]).toMatchObject({ count: '208', share: '50.5%', late: '7', rate: '3.4%', hot: false, tts: '14.2 h' })
    expect(v.channels[1]).toMatchObject({ rate: '8.3%', hot: true })
    expect(v.channels[2]).toMatchObject({ rate: '—', hot: false, tts: '—' })
    expect(v.note).toBe('21 shipped shipments have no order channel and are in no row.')
  })

  it('by market: grouped under the channel (busiest channel first, busiest market inside); no market says so', () => {
    const v = onTimeView(answer())
    expect(v.markets.map((m) => m.name)).toEqual(['Amazon IT', 'Amazon · no market', 'eBay IT', 'Shopify'])
    expect(v.markets[1]).toMatchObject({ count: '58', late: '4', rate: '6.9%', hot: true })
  })

  it('every shipment in a row: no note', () => {
    expect(onTimeView(answer({ totals: { shipped: 391, totalCostCents: 0, avgCostCents: null } })).note).toBeNull()
  })
})

describe('Packed by', () => {
  it('names, the old free-text entry, the median with its count; no median → —', () => {
    const rows = packerRows(answer())
    expect(rows.map((r) => r.name)).toEqual(['Sara M.', 'Luca R.', 'magazzino2'])
    expect(rows[0]).toMatchObject({ old: false, count: '231', cycle: '11 min', samples: '(198)' })
    expect(rows[1]).toMatchObject({ cycle: '—', samples: '' })
    expect(rows[2]).toMatchObject({ old: true, cycle: '2.2 h', samples: '(9)' })
    expect(packerRows(answer({ byPicker: [] }))).toEqual([])
  })

  it('a person never prints from an e-mail: a user with no name and a hidden entry are "A teammate", with no old-entry tag', () => {
    const rows = packerRows(answer({
      byPicker: [
        { operator: 'u1', displayName: 'Sara M.', known: true, hidden: false, count: 3, medianCycleMinutes: 11, samples: 3 },
        { operator: 'u9', displayName: null, known: true, hidden: false, count: 2, medianCycleMinutes: 11, samples: 2 },
        { operator: 'hidden-1', displayName: null, known: false, hidden: true, count: 1, medianCycleMinutes: null, samples: 0 },
        { operator: 'banco 3', displayName: null, known: false, hidden: false, count: 1, medianCycleMinutes: null, samples: 0 },
      ],
    }))
    expect(rows.map((r) => [r.id, r.name, r.old])).toEqual([
      ['u1', 'Sara M.', false], ['u9', 'A teammate', false], ['hidden-1', 'A teammate', false], ['banco 3', 'banco 3', true],
    ])
  })
})
