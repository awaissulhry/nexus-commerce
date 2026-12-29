import { describe, expect, it, vi } from 'vitest'
import { LEVELS_URL, readMoreLevels } from './valuationApi'
import {
  DEFAULT_VALUATION_PARAMS, NO_BRAND, amazonOthers, asOfFile, asOfLocationRows, brandMatches, brandOptions, byBrand, byWarehouse,
  channelWords, checkWords, defaultAsOf, gapLines, lateWords, layerRows, layerTotals, markedWords, parseValuationParams, savedByWords, savedLate, savedWords,
  serializeValuationParams, turnoverRows, valueRows, valueTotals, viewGroup, worthWords, yearAtFirst, yearEnd, yearEndState, yearLine, type ApiStockLevel,
  type TurnoverProduct,
} from './valuationModel'

const loc = (code: string, type = 'WAREHOUSE') => ({ id: `loc_${code}`, code, name: code === 'IT-MAIN' ? 'Main warehouse' : code, type })
const level = (sku: string, code: string, quantity: number, costPrice: number | null, type?: string): ApiStockLevel => ({
  id: `${sku}:${code}`, quantity, location: loc(code, type), product: { id: `p_${sku}`, sku, name: `Product ${sku}`, costPrice, thumbnailUrl: null },
})

describe('the address', () => {
  it('reads defaults and round-trips every key, keeping the window keys', () => {
    expect(parseValuationParams('')).toEqual(DEFAULT_VALUATION_PARAMS)
    const s = { ...DEFAULT_VALUATION_PARAMS, view: 'layers' as const, q: 'gale', wh: 'IT-MAIN', brand: ['Xavia', NO_BRAND], noCost: true, page: 2, pageSize: 100, days: 30, asOf: '2026-11-30', awh: 'IT-RICCIONE', fba: true, aq: 'x', apage: 3, sku: 'GALE-1', lpage: 2, year: 2025 }
    const q = serializeValuationParams(s, 'product=ABC&tab=cost')
    expect(q).toContain('product=ABC')
    expect(parseValuationParams(q)).toEqual(s)
    expect(serializeValuationParams(DEFAULT_VALUATION_PARAMS)).toBe('')
  })
  it('refuses bad values and reads the plan’s ?view=history as As of', () => {
    const p = parseValuationParams('view=history&days=12&pageSize=7&asOf=2026-02-30&year=12')
    expect(p.view).toBe('as-of')
    expect(p.days).toBe(365)
    expect(p.pageSize).toBe(50)
    expect(p.asOf).toBe('')
    expect(p.year).toBe(0)
    expect(viewGroup('turnover')).toBe('value')
    expect(viewGroup('year-end')).toBe('history')
  })
  it('defaults the As of day to the end of last month', () => {
    expect(defaultAsOf('2026-12-14')).toBe('2026-11-30')
    expect(defaultAsOf('2026-01-05')).toBe('2025-12-31')
  })
})

describe('value now', () => {
  const levels = [
    level('A', 'IT-MAIN', 6, 268), level('A', 'IT-RICCIONE', 2, 268), level('B', 'IT-MAIN', 9, 96.4),
    level('C', 'IT-MAIN', 4, null), level('D', 'IT-MAIN', 0, 10), level('F', 'AMAZON-EU', 50, 10, 'AMAZON_FBA'),
  ]
  it('one row per product, own warehouses only, biggest value first; no cost is "—", never €0', () => {
    const rows = valueRows(levels)
    expect(rows.map((r) => r.sku)).toEqual(['A', 'B', 'C'])
    expect(rows[0]).toMatchObject({ onHand: 8, cost: 268, value: 2144 })
    expect(rows[1]!.value).toBe(867.6)
    expect(rows[2]).toMatchObject({ onHand: 4, cost: null, value: null, share: null })
    expect(rows[0]!.share! + rows[1]!.share!).toBeCloseTo(100, 0)
  })
  it('a warehouse narrows the on hand', () => {
    expect(valueRows(levels, 'IT-RICCIONE')).toEqual([expect.objectContaining({ sku: 'A', onHand: 2, value: 536 })])
  })
  it('totals count no-cost units apart, and FBA is never added', () => {
    expect(valueTotals(valueRows(levels))).toEqual({ units: 21, value: 3011.6, products: 3, noCost: 1, noCostUnits: 4, onParents: 0, onDeleted: 0 })
    expect(valueTotals(valueRows([level('Z', 'IT-MAIN', 5, 0)])), 'a cost of 0 is no cost').toMatchObject({ value: 0, noCost: 1, noCostUnits: 5 })
    expect(byWarehouse(levels).map((w) => [w.code, w.units, w.value, w.noCost])).toEqual([['IT-MAIN', 19, 2475.6, 4], ['IT-RICCIONE', 2, 536, 0]])
  })
})

describe('every piece in an own warehouse is in the value', () => {
  const on = (sku: string, quantity: number, cost: number, over: { isParent?: boolean; deleted?: boolean } = {}): ApiStockLevel => { const l = level(sku, 'IT-MAIN', quantity, cost); return { ...l, product: { ...l.product, ...over } } }
  const levels = [on('JACKET', 7, 40, { isParent: true }), on('JACKET-M', 5, 41.5), on('GONE', 3, 10.05, { deleted: true }), on('GONE-FAMILY', 1, 2, { isParent: true, deleted: true })]
  it('🔴 a piece on a parent and on a deleted product counts, its row says what it is, and the tile names them', () => {
    const rows = valueRows(levels)
    expect(rows.map((r) => [r.sku, r.onHand, r.mark])).toEqual([['JACKET', 7, 'Parent'], ['JACKET-M', 5, null], ['GONE', 3, 'Deleted'], ['GONE-FAMILY', 1, 'Deleted']])
    const totals = valueTotals(rows)
    expect(totals).toMatchObject({ units: 16, value: 7 * 40 + 5 * 41.5 + 3 * 10.05 + 2, onParents: 7, onDeleted: 4 })
    expect(markedWords(totals)).toBe(' · 7 units on a parent · 4 units on a deleted product')
    expect(markedWords({ onParents: 0, onDeleted: 0 })).toBe('')
  })
  it('🔴 every page of the read asks for them; Overview reads its own numbers from the same shelves', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { asked.push(new URL(url, 'http://x').search); return { ok: true, status: 200, json: async () => ({ items: [] }) } })
    try { await readMoreLevels(3) } finally { vi.unstubAllGlobals() }
    for (const query of [new URL(LEVELS_URL, 'http://x').search, ...asked]) expect(query).toMatch(/^\?every=1&locationType=WAREHOUSE&pageSize=200/)
    expect(asked.map((query) => new URLSearchParams(query).get('page'))).toEqual(['2', '3'])
  })
})

describe('turnover', () => {
  const p = (sku: string, over: Partial<TurnoverProduct>): TurnoverProduct => ({
    productId: sku, sku, name: sku, thumbnailUrl: null, unitsSold: 0, revenueCents: 0, costPriceCents: 1000, totalStock: 0,
    currentInventoryValueCents: 0, cogsCents: 0, turnoverRatio: null, daysOfInventory: null, ...over,
  })
  it('fastest first, idle products out, no turnover last with its reason', () => {
    const rows = turnoverRows([p('slow', { totalStock: 5, allTurnoverRatio: 0.4, allDaysOfInventory: 912 }), p('idle', {}), p('fast', { unitsSold: 9, totalStock: 2, allTurnoverRatio: 9.4 }), p('gone', { unitsSold: 3 })])
    expect(rows.map((r) => r.sku)).toEqual(['fast', 'slow', 'gone'])
    expect(rows[2]!.why).toMatch(/No stock now, own or at Amazon/)
  })
  it('one scope: all-channel sales over own + Amazon FBA stock, never over own stock only (ST-11b)', () => {
    // 9 sold, 1 own + 8 at Amazon: the own-only ratio (the old 76.8× bug) must not show.
    const [row] = turnoverRows([p('fba', { unitsSold: 9, totalStock: 1, fbaStock: 8, turnoverRatio: 9, allTurnoverRatio: 1, allDaysOfInventory: 365 })])
    expect(row!.ratio).toBe(1)
    expect(row!.doh).toBe(365)
    // Stock only at Amazon still counts as stock.
    expect(turnoverRows([p('amz', { fbaStock: 4 })]).map((r) => r.why)).toEqual(['Nothing sold in this window.'])
  })
  it('names channels by market', () => {
    expect(channelWords({ channel: 'AMAZON', marketplace: 'IT' })).toBe('Amazon IT')
    expect(channelWords({ channel: 'SHOPIFY', marketplace: 'GLOBAL' })).toBe('Shopify')
  })
})

describe('as of, layers, year-end', () => {
  it('product × location rows beside today; the gap lines', () => {
    const rows = asOfLocationRows(
      [{ productId: 'p1', sku: 'S1', name: 'One', onHand: 5, exact: false, locations: [{ locationId: 'l1', code: 'IT-MAIN', name: '', type: 'WAREHOUSE', onHand: 3 }, { locationId: 'l2', code: 'IT-RICCIONE', name: '', type: 'WAREHOUSE', onHand: 2 }] }],
      [{ productId: 'p1', sku: 'S1', name: 'One', onHand: 4, exact: true, locations: [{ locationId: 'l1', code: 'IT-MAIN', name: '', type: 'WAREHOUSE', onHand: 4 }] }],
    )
    expect(rows.map((r) => [r.code, r.then, r.now, r.exact])).toEqual([['IT-MAIN', 3, 4, false], ['IT-RICCIONE', 2, 0, false]])
    expect(asOfFile('2026-12-31').map((c) => [c.header, c.value(rows[0])])).toEqual([
      ['SKU', 'S1'], ['Product', 'One'], ['Place', 'IT-MAIN'], ['Kind', 'Own warehouse'], ['On hand at the end of 2026-12-31', 3], ['On hand today', 4],
      ['Cost of one piece on 2026-12-31 (EUR)', ''], ['Cost of', 'not known'], ['Value at the end of 2026-12-31 (EUR)', ''], ['The movements add up', 'no'],
    ])
    expect(gapLines([{ productId: 'p1', sku: 'S1', levels: [{ code: 'IT-MAIN', quantity: 4, ledgerSum: 3, unexplained: 1 }] }])).toEqual(['S1 at IT-MAIN: the movements add up to 3, the shelf says 4.'])
  })
  it('layers newest first with value left; every layer counts', () => {
    const rows = layerRows([
      { id: 'a', receivedAt: '2026-11-02T00:00:00Z', unitCostCents: 9580, unitsReceived: 12, unitsRemaining: 3, inboundShipmentId: 'x', stockMovementId: null, notes: null, locationCode: 'IT-MAIN' },
      { id: 'b', receivedAt: '2026-12-08T00:00:00Z', unitCostCents: 9670, unitsReceived: 10, unitsRemaining: 6, inboundShipmentId: null, stockMovementId: null, notes: 'IN-2026-1204 · PO-1301', locationCode: null },
      { id: 'c', receivedAt: '2026-09-14T00:00:00Z', unitCostCents: 9200, unitsReceived: 8, unitsRemaining: 0, inboundShipmentId: null, stockMovementId: null, notes: null, locationCode: null },
    ])
    expect(rows.map((r) => [r.id, r.from, r.valueLeft, r.usedUp])).toEqual([['b', 'IN-2026-1204 · PO-1301', 580.2, false], ['a', 'Inbound receipt · IT-MAIN', 287.4, false], ['c', 'Receipt', 0, true]])
    expect(layerTotals(rows)).toEqual({ left: 9, value: 867.6 })
  })
  it('reads the live shape and a saved snapshot’s shape; a past year answered live is "missing"', () => {
    const live = yearEnd({
      year: 2026, asOf: '2026-12-14T00:00:00Z', source: 'live', total: { units: 238, valueEurCents: 1250090 },
      byLocation: [{ locationCode: 'IT-MAIN', locationName: 'Main warehouse', units: 229, valueEurCents: 1170270 }],
      byMethod: { FIFO: { units: 0, valueEurCents: 0 }, WAC: { units: 238, valueEurCents: 1250090 } },
      byCurrency: [{ currency: 'EUR', units: 238 }], vatTreatment: { netCapitalised: { units: 0 }, grossCapitalised: { units: 0 }, unknownVat: { units: 238 } },
    })
    expect(live).toMatchObject({ units: 238, valueCents: 1250090, methods: ['WAC'], currencies: ['EUR'], vat: 'Not recorded on the receipts' })
    const saved = yearEnd({
      year: 2025, asOf: '2025-12-31T22:59:00Z', source: 'snapshot', total: { units: 1112, valueEurCents: 5384220 },
      byLocation: { 'IT-MAIN': { units: 902, valueCents: 4310400 }, 'IT-RICCIONE': { units: 210, valueCents: 1073820 } },
      byMethod: { method: 'WAC' }, byCurrency: { EUR: 5384220 }, vatTreatment: { excluded: true }, notes: 'Rimanenze finali 2025',
    })
    expect(saved).toMatchObject({ methods: ['WAC'], currencies: ['EUR'], vat: 'Excluded (cost net of VAT)', notes: 'Rimanenze finali 2025' })
    expect(saved!.byLocation.map((l) => [l.code, l.valueCents])).toEqual([['IT-MAIN', 4310400], ['IT-RICCIONE', 1073820]])
    expect(yearEndState(saved, 2025, 2026)).toBe('snapshot')
    expect(yearEndState(live, 2026, 2026)).toBe('live')
    expect(yearEndState({ ...live!, year: 2024 }, 2024, 2026)).toBe('missing')
    expect(yearEnd(null)).toBeNull()
  })
  it('🔴 says that nobody has to do anything on 31 December, and later who kept the year', () => {
    const base = { total: { units: 121, valueEurCents: 9685756 }, asOf: '2026-12-31T23:59:59.000Z', year: 2026 }
    const kept = (at: string, by: string, files?: object) => yearEnd({ ...base, source: 'snapshot', saved: { at, valueEurCents: 1, by }, ...(files ? { files } : {}) })!
    expect(yearLine(yearEnd({ ...base, source: 'live' })!, 'live')).toMatch(/^You have nothing to do on 31 December\. Nexus keeps 2026 by itself at midnight/)
    expect(yearLine(kept('2026-12-31T23:00:01Z', 'system'), 'snapshot')).toBe('Nexus kept 2026 by itself. Download the files and send them to the accountant.')
    expect(yearLine(kept('2027-01-02T09:00:00Z', 'Anna Test'), 'snapshot')).toBe('2026 is kept. Download the files and send them to the accountant.')
    // In time: nothing more to say, also when a clock rang a blink too early.
    for (const at of ['2026-12-31T23:00:01Z', '2026-12-31T22:59:59.990Z', '2026-12-31T23:05:02Z']) expect([at, lateWords(kept(at, 'system'))]).toEqual([at, null])
    // Late: what the page says hangs on how much moved in between.
    const files = (movedSince: number) => ({ keptAt: '2027-01-01T08:20:00Z', movedSince, amazonAsked: null, withoutCost: 0 })
    expect(lateWords(kept('2027-01-01T08:20:00Z', 'system', files(0)))).toEqual({ tone: 'info', title: 'Kept on 1 Jan 2027, after the year was over', text: 'No piece moved in between: it is still the stock of 31 December 2026.' })
    expect(lateWords(kept('2027-01-01T08:20:00Z', 'system', files(1)))!.text).toMatch(/^1 movement came in between\. In the files the pieces of each place are counted back/)
    expect(lateWords(kept('2027-01-02T08:20:00Z', 'system'))!.text).toBe('It holds the stock of that day, not of 31 December 2026.')
    // Saved by a person before the end, and nobody kept it at midnight.
    const early = kept('2026-12-20T10:00:00Z', 'Anna Test')
    expect([yearLine(early, 'snapshot'), lateWords(early)!.title]).toEqual(['Nobody kept 2026 when it ended.', 'Saved on 20 Dec 2026, before the year was over'])
  })
  it('opens in December with the year that ends, else with the last one', () => {
    expect([yearAtFirst('2026-12-29', 2026), yearAtFirst('2027-01-01', 2027), yearAtFirst('2027-06-10', 2027)]).toEqual([2026, 2026, 2026])
  })
  it('what the machine writes as a note is no note; pieces without a cost come from the live value or from what was kept', () => {
    const of = (more: object) => yearEnd({ year: 2026, total: {}, ...more })!
    expect([of({ notes: 'cron-fired, late' }).notes, of({ notes: 'manual replay for 2026' }).notes, of({ notes: ' A note ' }).notes]).toEqual([null, null, 'A note'])
    expect([of({ unitsWithoutCost: 3 }).noCostUnits, of({ files: { keptAt: 'x', movedSince: null, withoutCost: 2 } }).noCostUnits, of({}).noCostUnits, of({}).files]).toEqual([3, 2, null, null])
  })
  it('🔴 says who saved the year: a person, Nexus by itself, or that nobody kept it', () => {
    const by = (name: string | null) => savedByWords({ saved: { at: '2026-12-31T23:00:00Z', valueCents: 1, by: name } })
    expect([by('Anna Test'), by('system'), by(null), savedByWords({ saved: null })]).toEqual(['Anna Test', 'Nexus, by itself', 'Not kept for this year', '—'])
  })
  it('says when a year was really saved; one saved in January holds the stock of January', () => {
    const base = { total: { units: 121, valueEurCents: 9685756 }, asOf: '2026-12-31T23:59:59.000Z' }
    const live = yearEnd({ ...base, year: 2026, source: 'live' })!
    expect(savedWords(live, 'live')).toBe('Live now · Nexus keeps it at midnight on 31 December')
    const again = yearEnd({ ...base, year: 2026, source: 'live', saved: { at: '2026-12-31T17:02:00.000Z', valueEurCents: 9685756 } })!
    expect(savedWords(again, 'live')).toBe('Live now · saved 31 Dec 2026 18:02 as €96,857.56')
    expect(savedLate(again)).toBeNull()
    const inTime = yearEnd({ ...base, year: 2026, source: 'snapshot', saved: { at: '2026-12-31T23:00:02.000Z', valueEurCents: 9685756 } })!
    expect([savedWords(inTime, 'snapshot'), savedLate(inTime)]).toEqual(['31 Dec 2026 (end of the year) · saved 1 Jan 2027 00:00', null])
    // Saved in the evening, five hours before the end: not the end of the year.
    const early = yearEnd({ ...base, year: 2026, source: 'snapshot', saved: { at: '2026-12-31T17:02:00.000Z', valueEurCents: 9685756 } })!
    expect([savedWords(early, 'snapshot'), savedLate(early)]).toEqual(['Saved 31 Dec 2026 18:02', null])
    // Nexus saves it itself in the first minute after midnight in Rome: that is the stock of the 31st. Twenty minutes or a day later is not.
    const at = (moment: string) => savedLate(yearEnd({ ...base, year: 2026, source: 'snapshot', saved: { at: moment, valueEurCents: 9555556 } })!)
    expect(['2026-12-31T23:00:02.000Z', '2026-12-31T23:20:02.000Z', '2027-01-01T00:00:02.000Z', '2027-01-01T23:00:02.000Z'].map(at)).toEqual([null, '1 Jan 2027', '1 Jan 2027', '2 Jan 2027'])
    expect(savedLate(yearEnd({ ...base, year: 2024, source: 'snapshot' })!)).toBeNull() // an older server does not say it
  })
  it('names what is not inside the value, and that the layers do not fit the shelves; a missing sum is not €0', () => {
    const v = yearEnd({
      year: 2026, asOf: '2026-12-31T23:59:59Z', source: 'live', total: { units: 121 }, byLocation: [{ locationCode: 'IT-MAIN', units: 121 }], byMethod: {}, byCurrency: [], vatTreatment: {},
      onTopEurCents: 750, layerCheck: { tooMany: { products: 1, units: 100, valueEurCents: 463636 }, missing: { products: 2, units: 7, valueEurCents: 5000, withoutCost: { products: 1, units: 3 } } },
      amazonFba: { units: 9, valueEurCents: 21000, withoutCost: { products: 1, units: 2 }, otherConditions: [{ condition: 'UNFULFILLABLE', units: 1 }, { condition: 'INBOUND', units: 0 }] },
    })!
    expect([v.valueCents, v.byLocation[0].valueCents, v.onTopCents]).toEqual([null, null, 750])
    expect(checkWords(v.check)).toBe('100 pieces too many (€4,636.36) and 7 pieces too few (€50.00; for 3 nobody knows a cost)')
    expect(v.amazon).toEqual({ units: 9, valueCents: 21000, unitsWithoutCost: 2, others: [{ condition: 'UNFULFILLABLE', units: 1 }] })
    expect(amazonOthers(v.amazon!.others)).toBe('1 damaged')
    // A year saved before: nothing was kept, and the layers that agree say nothing.
    const old = yearEnd({ year: 2024, total: { units: 1, valueEurCents: 100 } })!
    expect([old.onTopCents, old.check, old.amazon, checkWords(old.check)]).toEqual([null, null, null, null])
    expect(checkWords({ tooMany: 0, tooManyCents: 0, missing: 0, missingCents: 0, withoutCost: 0 })).toBeNull()
    expect(checkWords({ tooMany: 0, tooManyCents: 0, missing: 1, missingCents: 0, withoutCost: 1 })).toBe('1 piece too few (nobody knows what they cost)')
  })
})

describe('By brand (SK-4a: GET /api/stock rows carry the brand)', () => {
  const branded = (sku: string, code: string, quantity: number, cost: number | null, brand: string | null): ApiStockLevel => {
    const l = level(sku, code, quantity, cost)
    return { ...l, product: { ...l.product, brand } }
  }
  const rows = valueRows([
    branded('A', 'IT-MAIN', 10, 5, 'Xavia'), branded('B', 'IT-MAIN', 2, null, 'Xavia'),
    branded('C', 'IT-MAIN', 4, 100, 'Gale'), branded('D', 'IT-MAIN', 3, 1, null), branded('E', 'IT-MAIN', 1, 1, '  '),
  ])
  it('sums value per brand, biggest first; no-cost units counted, not valued; blank and missing = No brand', () => {
    expect(byBrand(rows)).toEqual([
      { key: 'Gale', label: 'Gale', units: 4, value: 400, noCost: 0, products: 1 },
      { key: 'Xavia', label: 'Xavia', units: 12, value: 50, noCost: 2, products: 2 },
      { key: NO_BRAND, label: 'No brand', units: 4, value: 4, noCost: 0, products: 2 },
    ])
  })
  it('offers brands A → Z with No brand last, and filters by the picked ones', () => {
    expect(brandOptions(rows).map((o) => o.label)).toEqual(['Gale', 'Xavia', 'No brand'])
    expect(rows.filter((r) => brandMatches(r, [NO_BRAND])).map((r) => r.sku).sort()).toEqual(['D', 'E'])
    expect(rows.filter((r) => brandMatches(r, [])).length).toBe(5)
  })
})

describe('worthWords', () => {
  it('a brand whose units have no cost is not known, never €0.00', () => {
    expect(worthWords({ units: 11250, noCost: 11250, value: 0 })).toBe('Not known')
    expect(worthWords({ units: 12, noCost: 2, value: 610 })).toBe('€610.00')
    expect(worthWords({ units: 0, noCost: 0, value: 0 })).toBe('€0.00')
  })
})
