import { describe, expect, it } from 'vitest'
import {
  NO_BRAND, stockoutBrands,
  DEFAULT_INSIGHTS, ageBuckets, cleared, filterSlow, filterStockouts, filtersOn, knownHint, marginBy, markWords, parseInsightsParams,
  serializeInsightsParams, slowRows, slowTiles, stockoutRows, stockoutTiles, stockoutWeeks, tiedUpWords, toggleMarked, writeOffBars, writeOffFacts, writeOffNote,
  writeOffTargets, writeOffWhy,
  type ApiSlowMover, type ApiStockout, type WriteOffsAnswer,
} from './insightsModel'

const NOW = Date.parse('2026-12-14T10:00:00Z')
const ev = (o: Partial<ApiStockout>): ApiStockout => ({
  id: 'e1', productId: 'p1', sku: 'GALE-JKT-BLK-M', locationId: 'L1', location: { code: 'IT-MAIN', name: 'Main' },
  startedAt: '2026-12-09T08:00:00Z', endedAt: null, detectedBy: 'cron', velocityAtStart: '2.20', durationDays: null,
  estimatedLostUnits: 11, estimatedLostRevenue: 163900, estimatedLostMargin: 85200, notes: 'PO-1310 due 18 Dec', ...o,
})

describe('the address', () => {
  it('is the state, defaults left out', () => {
    expect(serializeInsightsParams(DEFAULT_INSIGHTS)).toBe('')
    const p = parseInsightsParams('view=slow-movers&idle=180&group=dormant,bogus&window=12&status=open')
    expect(p).toMatchObject({ view: 'slow-movers', idle: 180, group: ['dormant'], window: 90, status: ['open'] })
    expect(parseInsightsParams(serializeInsightsParams(p))).toEqual(p)
    expect(parseInsightsParams('view=nope').view).toBe('stockouts')
  })
  it('counts and clears the filters of the view shown', () => {
    const p = parseInsightsParams('status=open&location=L1&q=gale')
    expect(filtersOn(p)).toBe(3)
    expect(filtersOn(cleared(p))).toBe(0)
  })
})

describe('stockouts', () => {
  const rows = stockoutRows([
    ev({}),
    ev({ id: 'e2', sku: 'XAVIA-HLM', endedAt: '2026-12-08T08:00:00Z', startedAt: '2026-12-02T08:00:00Z', durationDays: '6.00', estimatedLostMargin: 142000, detectedBy: 'movement' }),
    ev({ id: 'e3', sku: 'AIREON-VEST', locationId: 'L2', location: { code: 'IT-RICCIONE', name: 'R' }, estimatedLostRevenue: null, estimatedLostMargin: null }),
  ], NOW)

  it('counts an open event to now and keeps an unknown amount unknown', () => {
    expect(rows[0]!.open).toBe(true)
    expect(Math.round(rows[0]!.days)).toBe(5)
    expect(rows[2]!.lostMargin).toBeNull()
  })
  it('sorts by lost margin, filters, and the tiles follow the filters', () => {
    expect(filterStockouts(rows, DEFAULT_INSIGHTS).map((r) => r.id)).toEqual(['e2', 'e1', 'e3'])
    const open = filterStockouts(rows, { ...DEFAULT_INSIGHTS, status: ['open'] })
    const t = stockoutTiles(open)
    expect(t).toMatchObject({ count: 2, open: 2, lostUnits: 22 })
    expect(t.lostMargin).toEqual({ cents: 85200, unknown: 1 })
    expect(knownHint(t.lostMargin, 'an estimate', 'no price or cost')).toBe('an estimate · 1 unknown')
    expect(stockoutTiles([rows[2]!]).lostMargin).toEqual({ cents: null, unknown: 1 })
    expect(filterStockouts(rows, { ...DEFAULT_INSIGHTS, found: ['movement'] }).map((r) => r.id)).toEqual(['e2'])
  })
  it('buckets new stockouts per week by warehouse, and margin by warehouse', () => {
    const w = stockoutWeeks(rows, 90, NOW)
    expect(w.step).toBe('week')
    expect(w.buckets.reduce((a, b) => a + b.value, 0)).toBe(3)
    expect(w.buckets[w.buckets.length - 1]!.parts).toMatchObject({ L1: 1, L2: 1 })
    expect(stockoutWeeks(rows, 30, NOW).buckets).toHaveLength(30)
    expect(marginBy(rows, 'warehouse')).toEqual([
      { id: 'L1', label: 'IT-MAIN', cents: 227200, stockouts: 2 },
      { id: 'L2', label: 'IT-RICCIONE', cents: null, stockouts: 1 },
    ])
  })
})

describe('stockouts by brand', () => {
  const rows = stockoutRows([
    ev({ id: 'a', brand: 'Aireon' }), ev({ id: 'b', brand: ' Aireon ', estimatedLostMargin: 1000 }),
    ev({ id: 'c', brand: 'Zeta', estimatedLostMargin: null }), ev({ id: 'd' }),
  ], NOW)
  it('🔴 the filter and the bars know the brand; a product without one is "No brand", last in the list', () => {
    expect(stockoutBrands(rows)).toEqual([{ value: 'Aireon', label: 'Aireon' }, { value: 'Zeta', label: 'Zeta' }, { value: NO_BRAND, label: 'No brand' }])
    const p = parseInsightsParams('brand=Aireon,(none)&by=brand')
    expect(filterStockouts(rows, p).map((r) => r.id).sort()).toEqual(['a', 'b', 'd'])
    expect([filtersOn(p), cleared(p).brand, cleared(p).by]).toEqual([1, [], 'brand'])
    expect(parseInsightsParams(serializeInsightsParams(p))).toEqual(p)
    expect(marginBy(rows, 'brand')).toEqual([
      { id: 'Aireon', label: 'Aireon', cents: 86200, stockouts: 2 }, { id: NO_BRAND, label: 'No brand', cents: 85200, stockouts: 1 }, { id: 'Zeta', label: 'Zeta', cents: null, stockouts: 1 },
    ])
  })
})

describe('slow movers', () => {
  const api = (o: Partial<ApiSlowMover>): ApiSlowMover => ({
    id: 'p', sku: 'S', name: 'N', abcClass: 'C', totalStock: 5, unitCostCents: 7938, capitalTiedUpCents: 39690, lastMovementAt: null, daysSinceLastMovement: 131, bucket: 'SLOW', ...o,
  })
  const rows = slowRows([
    api({ id: 'a', daysSinceLastMovement: 212, bucket: 'DORMANT', totalStock: 6, capitalTiedUpCents: 37548 }),
    api({ id: 'b' }),
    api({ id: 'c', daysSinceLastMovement: 40, bucket: 'OK', totalStock: 10 }),
    api({ id: 'd', daysSinceLastMovement: null, bucket: 'DORMANT', unitCostCents: null, capitalTiedUpCents: null, totalStock: 3 }),
  ])
  it('shows no capital when no cost is known, and keeps only what did not move for the days picked', () => {
    expect(rows[3]!.capital).toBeNull()
    expect(filterSlow(rows, DEFAULT_INSIGHTS).map((r) => r.id)).toEqual(['b', 'a', 'd'])
    expect(filterSlow(rows, { ...DEFAULT_INSIGHTS, idle: 30 }).map((r) => r.id)).toContain('c')
    expect(filterSlow(rows, { ...DEFAULT_INSIGHTS, group: ['dormant'] }).map((r) => r.id)).toEqual(['a', 'd'])
  })
  it('marked for write-off: the filter stands in the address; the tile shows every marked one', () => {
    const marks = [{ productId: 'c', at: '2026-12-14T08:20:00Z', by: 'Anna Test', reason: 'mould' }]
    const all = slowRows([api({ id: 'b' }), api({ id: 'c', daysSinceLastMovement: 40, bucket: 'OK' })], marks)
    const p = parseInsightsParams('view=slow-movers&marked=1&group=dormant')
    expect(filterSlow(all, p)).toEqual([])
    const tile = toggleMarked(parseInsightsParams('view=slow-movers&group=dormant'))
    expect(filterSlow(all, tile).map((r) => r.id)).toEqual(['c'])
    expect(toggleMarked(tile)).toEqual(parseInsightsParams('view=slow-movers'))
    expect(markWords(all[1]!.mark!, { now: NOW, timeZone: 'Europe/Rome' })).toBe('marked today 09:20 by Anna Test · mould')
    expect([filtersOn(p), cleared(p).marked, serializeInsightsParams(p)]).toEqual([2, false, 'view=slow-movers&group=dormant&marked=1'])
  })
  it('tiles and the age buckets', () => {
    const t = slowTiles(filterSlow(rows, DEFAULT_INSIGHTS), 1000)
    expect(t).toMatchObject({ dormant: 2, slow: 1, stockValueCents: 100000 })
    expect(t.capital).toEqual({ cents: 77238, unknown: 1 })
    expect(t.share).toBe(77.2)
    expect(slowTiles(filterSlow(rows, DEFAULT_INSIGHTS), 614.2).share, 'never over 100 %').toBeNull()
    expect(tiedUpWords(t.dormantCapital, (c) => `€${c! / 100}`)).toBe('€375.48 tied up · 1 without a cost')
    expect(tiedUpWords(t.slowCapital, (c) => `€${c! / 100}`)).toBe('€396.9 tied up')
    expect(ageBuckets(rows, 900).total, 'the read leaves out what moved in 30 days; its total does not').toBe(900)
    const a = ageBuckets(rows)
    expect(a.total).toBe(24)
    expect(a.parts.map((p) => p.units)).toEqual([10, 0, 5, 9])
  })
})

describe('write-offs', () => {
  const answer = (o: Partial<WriteOffsAnswer> = {}): WriteOffsAnswer => ({
    from: '2026-12-01', costs: true, units: 6, valueCents: 9000, unitsAtToday: 0, unitsWithoutCost: 0,
    reasons: [{ id: 'DAMAGE', units: 5, valueCents: 9000, unitsAtToday: 0, unitsWithoutCost: 0 }, { id: 'OTHER', units: 1, valueCents: null, unitsAtToday: 0, unitsWithoutCost: 1 }], ...o,
  })
  it('🔴 a reason has its fiscal word, its pieces and its value; hidden money is no "not known"', () => {
    expect(writeOffBars(answer())).toEqual([{ id: 'DAMAGE', label: 'Damage (danneggiamento)', units: 5, cents: 9000 }, { id: 'OTHER', label: 'No reason given', units: 1, cents: null }])
    expect(writeOffBars(answer({ costs: false })).map((b) => b.cents)).toEqual([undefined, undefined])
  })
  it('🔴 the value says how many pieces count at today’s cost and how many have none', () => {
    expect(writeOffNote(answer())).toBe('At cost, without VAT: the cost that was kept when the pieces left.')
    expect(writeOffNote(answer({ unitsAtToday: 1, unitsWithoutCost: 2 }))).toBe('At cost, without VAT: the cost that was kept when the pieces left. 1 piece has none kept and counts at today’s cost. 2 pieces have no cost: not in the value.')
    expect(writeOffNote(answer({ unitsWithoutCost: 6 }))).toMatch(/^No cost is known/)
    expect(writeOffNote(answer({ units: 0 }))).toMatch(/^Nothing was written off/)
  })
  const slow = (o: Partial<ApiSlowMover>) => slowRows([{
    id: 'p', sku: 'S', name: 'N', abcClass: 'C', totalStock: 13, unitCostCents: 1000, capitalTiedUpCents: 13000, lastMovementAt: null, daysSinceLastMovement: 131, bucket: 'SLOW',
    shelves: [
      { levelId: 'l1', locationId: 'main', code: 'IT-MAIN', onHand: 9, reserved: 3, bins: [{ code: 'A-03-2', units: 7 }, { code: 'A-04', units: 2 }] },
      { levelId: 'l2', locationId: 'ric', code: 'IT-RICCIONE', onHand: 4, reserved: 0, bins: [] },
    ], fbaUnits: 16, ...o,
  }])
  it('takes from the own shelves only, with their bins and the unit cost', () => {
    const rows = slow({})
    expect(writeOffWhy(rows[0]!)).toBeNull()
    const t = writeOffTargets(rows)
    expect(t.map((x) => [x.id, x.locationCode, x.onHand, x.reserved, x.free])).toEqual([['p:main', 'IT-MAIN', 9, 3, 6], ['p:ric', 'IT-RICCIONE', 4, 0, 4]])
    expect(t.map(writeOffFacts(rows))).toEqual([{ bins: 'bins A-03-2 (7), A-04 (2)', unitCostCents: 1000 }, { bins: 'no bin', unitCostCents: 1000 }])
  })
  it('gives no write-off to a product only Amazon holds, or without an own shelf, and says why', () => {
    const fba = slow({ shelves: [] })
    expect(writeOffWhy(fba[0]!)).toEqual({ short: 'Amazon FBA only', long: 'Amazon holds these units: an Amazon FBA quantity is never changed here.' })
    expect(writeOffTargets(fba)).toEqual([])
    expect(writeOffWhy(slow({ shelves: [], fbaUnits: 0 })[0]!)?.short).toBe('Not on an own shelf')
  })
})
