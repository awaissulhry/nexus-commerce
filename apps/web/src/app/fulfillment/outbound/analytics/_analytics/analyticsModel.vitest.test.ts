/**
 * Outbound › Analytics (U13) — the words and the maths of the page: the window switch, the five tiles (p95 · p99, late
 * rate, cost words, coverage), the trend bars and the server's cost check in the board's words.
 */
import { describe, expect, it } from 'vitest'
import {
  EMPTY, analyticsUrl, busiestFirst, carrierRows, carrierWords, channelWords, costInsight, costView, countNoun, dayWords,
  daysQuery, hoursWords, lateHot, minutesWords, onTimeView, packerRows, parseDays, percentWords, rateWords,
  readFailedWords, shareBar, sourceWords, tilesFor, trendView, windowOptions, windowWords,
  bucketRows, carrierBars, channelBars, costBars, dayShipmentsQuery, marketBars, noPackerWords, pickedWords, previousTotals, shippedVsWords,
  spreadWords, tileDeltas,
  type AnalyticsAnswer,
} from './analyticsModel'
import { csvColumns, csvRows, exportHeld } from './analyticsCsv'
import { toCsv } from '@/design-system/grid/export/gridCsv'
import { centsWords } from '../../../_lib/money'
import { isNoRight } from '../../../_lib/readErrorWords'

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
      { date: '2026-12-07', ships: 3, late: 1, onTime: 2, costCents: 1800, costCount: 3, medianHours: 12 },
      { date: '2026-12-08', ships: 21, late: 2, onTime: 18, costCents: 13000, costCount: 20, medianHours: 20.5 },
      { date: '2026-12-09', ships: 0, late: 0, onTime: 0, costCents: 0, costCount: 0, medianHours: null },
    ],
    timeToShipBuckets: [
      { key: 'LT_12H', fromHours: 0, toHours: 12, count: 142 },
      { key: 'H12_24', fromHours: 12, toHours: 24, count: 128 },
      { key: 'H24_48', fromHours: 24, toHours: 48, count: 122 },
      { key: 'H48_72', fromHours: 48, toHours: 72, count: 17 },
      { key: 'GT_72H', fromHours: 72, toHours: null, count: 3 },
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

  it('says the window as the server counts it: whole Rome days, from the trend\'s own first and last day', () => {
    expect(dayWords('2026-11-10')).toBe('Tue 10 Nov')
    expect(dayWords('2026-12-09', true)).toBe('Wed 9 Dec 2026')
    expect(windowWords(answer())).toBe('Mon 7 Dec – Wed 9 Dec 2026 · Rome days · shipped shipments only')
    expect(windowWords(answer({ trend: [] }))).toBe('Rome days · shipped shipments only')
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
  it('draws the five tiles in the board\'s order and words, each with its readings per day', () => {
    const tiles = tilesFor(answer())
    expect(tiles.map((t) => [t.label, t.value, t.hint])).toEqual([
      ['Shipped', '412', ''],
      ['Median time to ship', '18.6 h', ''],
      ['Late rate', '5.6%', ''],
      ['Average label cost', '€6.84', ''],
      ['Shipments with a cost', '89.1%', '367 of 412 carry a label cost'],
    ])
    expect(tiles.filter((t) => t.estimated).map((t) => t.label)).toEqual(['Average label cost'])
    expect(tiles[0].trend?.values).toEqual([3, 21, 0])
    expect(tiles[1].trend?.values).toEqual([12, 20.5, null])
    expect(tiles[2].trend?.values).toEqual([1 / 3, 2 / 20, null])
    expect(tiles[3].trend?.values).toEqual([600, 650, null])
    expect(tiles[4].trend).toBeNull()
    // No window before read: no deltas.
    expect(tiles.map((t) => t.delta)).toEqual([null, null, null, null, null])
  })

  it('late rate counts only shipments with a ship-by, and turns hot above 4 %', () => {
    expect(tilesFor(answer({ sla: { onTime: 300, late: 12, lateRate: 12 / 312 } }))[2]).toMatchObject({ value: '3.8%', hot: false })
    expect(tilesFor(answer())[2].hot).toBe(true)
    const none = tilesFor(answer({ sla: { onTime: 0, late: 0, lateRate: null } }))[2]
    expect([none.value, none.hint, none.hot]).toEqual(['—', 'No shipped order has a ship-by', false])
  })

  it('no times, no costs: dashes with words, never a made-up zero', () => {
    const empty = answer({
      totals: { shipped: 4, totalCostCents: 0, avgCostCents: null },
      cost: { bySource: [], estimatedCostCents: 0, estimated: false, coverage: { withCost: 0, total: 4 } },
      timeToShipHours: { median: null, p95: null, p99: null, count: 0 },
    })
    const [, median, , cost, cover] = tilesFor(empty)
    expect([median.value, median.hint]).toEqual(['—', 'No shipped order has a purchase date'])
    const nothing = answer({ totals: { shipped: 0, totalCostCents: 0, avgCostCents: null }, timeToShipHours: { median: null, p95: null, p99: null, count: 0 } })
    expect(tilesFor(nothing)[1]).toMatchObject({ value: '—', hint: 'Nothing shipped in this window' })
    expect([cost.value, cost.hint, cost.estimated]).toEqual(['—', 'No shipment carries a cost', false])
    expect([cover.value, cover.hint]).toEqual(['0.0%', '0 of 4 carry a label cost'])
  })

  it('the window before = the server\'s `previous` (W4); deltas in the board words and tones, the median\'s too', () => {
    // Before: 389 shipped, 20 late of 389 with a ship-by, €6.84 average over 340 with a cost, median 19.4 h.
    const a = answer({ previous: { days: 30, shipped: 389, late: 20, onTime: 369, totalCostCents: 232560, costCount: 340, medianTimeToShipHours: 19.4 } })
    const prev = previousTotals(a)!
    expect(prev).toEqual({ days: 30, shipped: 389, late: 20, onTime: 369, costCents: 232560, costCount: 340, medianHours: 19.4 })
    expect(previousTotals(answer())).toBeNull()
    const d = tileDeltas(a, prev)
    expect(d.shipped).toEqual({ value: '+6%', tone: 'positive' })
    // The board's "−0.8 h": a shorter median is good news.
    expect(d.median).toEqual({ value: '−0.8 h', tone: 'positive' })
    expect(tileDeltas(a, { ...prev, medianHours: 17 }).median).toEqual({ value: '+1.6 h', tone: 'negative' })
    expect(tileDeltas(a, { ...prev, medianHours: null }).median).toBeNull()
    expect(d.late).toEqual({ value: '+0.4 pt', tone: 'negative' })
    expect(d.cost).toEqual({ value: 'same as before', tone: 'neutral' })
    const tiles = tilesFor(a, prev)
    expect(tiles[1].delta).toEqual({ value: '−0.8 h', tone: 'positive' })
    // A big % over a nearly empty window says what it compares with.
    expect(tiles[0].hint).toBe('vs 389 in the 30 days before')
    expect(shippedVsWords(null)).toBe('')
    expect(tileDeltas(a, { ...prev, shipped: 500 }).shipped).toEqual({ value: '−18%', tone: 'negative' })
    expect(tileDeltas(a, { ...prev, costCents: 340 * 700 }).cost).toEqual({ value: '−€0.16', tone: 'positive' })
    expect(tileDeltas(a, { ...prev, shipped: 0 }).shipped).toBeNull()
  })
})

describe('the trend', () => {
  it('names each Rome day by its date; stacks on time, late and no ship-by; the end of the axis is Today', () => {
    const view = trendView(answer())
    expect(view.days).toEqual([
      { id: '2026-12-07', value: 3, label: 'Mon 7 Dec: 3 shipped, 1 late', parts: { onTime: 2, late: 1, none: 0 } },
      { id: '2026-12-08', value: 21, label: 'Tue 8 Dec: 21 shipped, 2 late', parts: { onTime: 18, late: 2, none: 1 } },
      { id: '2026-12-09', value: 0, label: 'Wed 9 Dec: 0 shipped', parts: { onTime: 0, late: 0, none: 0 } },
    ])
    expect(view.sub).toBe('On time and late per Rome day · busiest day 21')
    expect(view.foot).toBe('24 shipped, 3 late in 3 Rome days')
    expect([view.start, view.end, view.hasNone]).toEqual(['Mon 7 Dec', 'Today', true])
    expect(view.sub).not.toContain('UTC')
  })

  it('an empty trend says so without dates', () => {
    const view = trendView(answer({ trend: [] }))
    expect([view.days, view.foot, view.start, view.end]).toEqual([[], '0 shipped, 0 late in 0 Rome days', '', ''])
  })

  it('a pressed day: one line (board O29), and its parcels in Shipments by the shipped Rome day', () => {
    expect(pickedWords(answer().trend[1])).toBe('Tue 8 Dec: 21 shipped, 2 late · press again to clear')
    expect(pickedWords(answer().trend[2])).toBe('Wed 9 Dec: 0 shipped, 0 late · press again to clear')
    expect(dayShipmentsQuery('2026-12-08')).toEqual({ tab: 'delivered', shippedFrom: '2026-12-08', shippedTo: '2026-12-08' })
  })
})

describe('the cards as bar lists (visual pass)', () => {
  it('time to ship: five buckets, 48 h on in warning, 72 h on in danger; median · p95 · p99 under them', () => {
    expect(bucketRows(answer()).map((b) => [b.label, b.value, b.sub, b.tone])).toEqual([
      ['Under 12 h', 142, '34.5% of shipments', 'cat-1'],
      ['12–24 h', 128, '31.1% of shipments', 'cat-1'],
      ['24–48 h', 122, '29.6% of shipments', 'cat-1'],
      ['48–72 h', 17, '4.1% of shipments', 'warning'],
      ['Over 72 h', 3, '0.7% of shipments', 'danger'],
    ])
    expect(spreadWords(answer())).toBe('Median 18.6 h · p95 41.2 h · p99 2.6 d')
    expect(bucketRows(answer({ timeToShipBuckets: undefined }))).toEqual([])
    // Phone (board O29AnalyticsPhone): no sub line, the value reads "142 · 34.5%".
    expect(bucketRows(answer(), true)[0]).toMatchObject({ sub: '', valueText: '142 · 34.5%' })
  })

  it('carriers, channels and markets: shipped with on time / late / no ship-by parts; cost or speed in the sub line', () => {
    expect(carrierBars(answer()).map((c) => [c.label, c.sub, c.valueText, c.parts])).toEqual([
      ['Sendcloud', '€7.36 per shipment · €1,736.00 · estimated', '248 · 17 late', { onTime: 229, late: 17, none: 2 }],
      ['Amazon Buy Shipping', '€5.93 per shipment · €776.83', '131 · 4 late', { onTime: 125, late: 4, none: 2 }],
      ['Manual carrier', 'No cost stored', '33 · 0 late', { onTime: 0, late: 0, none: 33 }],
    ])
    expect(channelBars(answer())[0]).toMatchObject({ label: 'Amazon', sub: '3.4% late · 14.2 h to ship on average', valueText: '208 · 7 late' })
    // Phone: the shorter words.
    expect(carrierBars(answer(), true).map((c) => c.sub)).toEqual(['€7.36 each · estimated', '€5.93 each', 'No cost stored'])
    expect(channelBars(answer(), true)[0].sub).toBe('3.4% late · 14.2 h')
    expect(marketBars(answer()).map((m) => [m.label, m.valueText])).toEqual([
      ['Amazon IT', '150 · 3 late'], ['Amazon · no market', '58 · 4 late'], ['eBay IT', '112 · 9 late'], ['Shopify', '71 · 0 late'],
    ])
  })

  it('label cost by source: the cost per source, estimated in warning', () => {
    expect(costBars(answer()).map((c) => [c.label, c.sub, c.value, c.tone])).toEqual([
      ['Sendcloud method price', '236 shipments · 69.1% · estimated', 173600, 'warning'],
      ['Amazon Buy Shipping quote', '131 shipments · 30.9%', 77683, 'cat-1'],
    ])
    expect(costBars(answer(), true).map((c) => c.sub)).toEqual(['236 shipments · estimated', '131 shipments'])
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
  })

  it('a refused read names the permission; any other keeps the server\'s words', () => {
    expect(isNoRight(readFailedWords(403, 'Forbidden'))).toBe(true)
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
    expect(minutesWords(130)).toBe('130 min')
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

  it('coverage, and why some have none (from the carriers)', () => {
    const v = costView(answer())
    expect(v.coverage).toBe('367 of 412 shipped shipments carry a cost (89.1%)')
    expect(v.coverageWhy).toBe('45 have none (Sendcloud 12, Manual carrier 33). They are left out of the average.')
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
    expect(rows[2]).toMatchObject({ old: true, cycle: '130 min', samples: '(9)' })
    // 412 shipped, 231 + 17 + 164 = 412 with a packer: no line; fewer → it says how many have none.
    expect(noPackerWords(answer())).toBeNull()
    expect(noPackerWords(answer({ totals: { shipped: 421, totalCostCents: 0, avgCostCents: null } }))).toBe('No packer stored: 9 shipments')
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

describe('Export CSV', () => {
  const file = (a: AnalyticsAnswer) => toCsv(csvRows(a), csvColumns(a)).split('\r\n')
  it('every card of the page in one file, in the words of the page, with plain numbers', () => {
    const lines = file(answer())
    expect(lines[0]).toBe('Part,Name,Shipped,On time,Late,Late rate (%),"Time to ship, median (hours)","Time to ship, average (hours)","Created to packed, median (minutes)",Shipments with a label cost,Label cost (EUR),Average label cost (EUR)')
    expect(lines).toContain('All,3 days,412,389,23,5.6,18.6,,,367,2512.83,6.85')
    expect(lines).toContain('Day,2026-12-08,21,18,2,10.0,20.5,,,20,130.00,6.50')
    expect(lines).toContain('Time to ship,Under 12 h,142,,,,,,,,,')
    expect(lines).toContain('Carrier,Sendcloud,248,229,17,6.9,,,,236,1736.00,7.36')
    expect(lines).toContain('Channel,Amazon,208,201,7,3.4,,14.2,,,,')
    expect(lines).toContain('Market,Amazon · no market,58,54,4,6.9,,,,,,')
    expect(lines).toContain('Label cost by source,Sendcloud method price (estimated),236,,,,,,,236,1736.00,7.36')
    expect(lines).toContain('Packed by,Sara M.,231,,,,,,11,,,')
    expect(lines).toHaveLength(1 + 1 + 3 + 5 + 3 + 3 + 4 + 2 + 3)
  })
  it('what is not known is an empty cell, never 0', () => {
    const lines = file(answer())
    expect(lines).toContain('Day,2026-12-09,0,0,0,,,,,0,,')
    expect(lines).toContain('Carrier,Manual carrier,33,0,0,,,,,0,,')
    expect(lines).toContain('Packed by,Luca R.,164,,,,,,,,,')
  })
  it('🔴 a person who may not see what labels cost gets a file without those columns', () => {
    const shown = answer()
    const a = answer({
      totals: { shipped: 412 } as never,
      cost: { ...shown.cost, bySource: shown.cost.bySource.map(({ totalCostCents: _c, ...x }) => x as never), estimatedCostCents: undefined as never },
      byCarrier: shown.byCarrier.map(({ totalCostCents: _t, avgCostCents: _a, ...x }) => x as never),
      trend: shown.trend.map(({ costCents: _c, ...x }) => x),
    })
    const text = file(a).join('\n')
    expect(text).not.toMatch(/cost \(EUR\)|Shipments with a label cost|NaN|Hidden|undefined/)
    expect(text).toContain('Carrier,Sendcloud,248,229,17,6.9,,,')
  })
  it('the button waits while it reads, after a failed read and when nothing was shipped', () => {
    expect([exportHeld(null, false), exportHeld(null, true), exportHeld(answer({ totals: { shipped: 0, totalCostCents: 0, avgCostCents: null } }), false), exportHeld(answer(), true)])
      .toEqual(['Reading the numbers…', 'The numbers could not be read', 'Nothing shipped in this window', null])
  })
})
