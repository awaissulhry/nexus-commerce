import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INSIGHTS, ageBuckets, cleared, filterSlow, filterStockouts, filtersOn, knownHint, marginByWarehouse, parseInsightsParams,
  serializeInsightsParams, slowRows, slowTiles, stockoutRows, stockoutTiles, stockoutWeeks, writeOffBody, writeOffByReason, writeOffHeld,
  writeOffPlaces, type ApiLevel, type ApiSlowMover, type ApiStockout,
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
    expect(knownHint(t.lostMargin, 'an estimate', 'no price or cost')).toBe('an estimate · 1 stockout without a price or cost')
    expect(stockoutTiles([rows[2]!]).lostMargin).toEqual({ cents: null, unknown: 1 })
    expect(filterStockouts(rows, { ...DEFAULT_INSIGHTS, found: ['movement'] }).map((r) => r.id)).toEqual(['e2'])
  })
  it('buckets new stockouts per week by warehouse, and margin by warehouse', () => {
    const w = stockoutWeeks(rows, 90, NOW)
    expect(w.step).toBe('week')
    expect(w.buckets.reduce((a, b) => a + b.value, 0)).toBe(3)
    expect(w.buckets[w.buckets.length - 1]!.parts).toMatchObject({ L1: 1, L2: 1 })
    expect(stockoutWeeks(rows, 30, NOW).buckets).toHaveLength(30)
    expect(marginByWarehouse(rows)).toEqual([
      { id: 'L1', label: 'IT-MAIN', cents: 227200, stockouts: 2 },
      { id: 'L2', label: 'IT-RICCIONE', cents: null, stockouts: 1 },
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
    api({ id: 'd', daysSinceLastMovement: null, bucket: 'DORMANT', unitCostCents: null, capitalTiedUpCents: 0, totalStock: 3 }),
  ])
  it('shows no capital when no cost is known, and keeps only what did not move for the days picked', () => {
    expect(rows[3]!.capital).toBeNull()
    expect(filterSlow(rows, DEFAULT_INSIGHTS).map((r) => r.id)).toEqual(['b', 'a', 'd'])
    expect(filterSlow(rows, { ...DEFAULT_INSIGHTS, idle: 30 }).map((r) => r.id)).toContain('c')
    expect(filterSlow(rows, { ...DEFAULT_INSIGHTS, group: ['dormant'] }).map((r) => r.id)).toEqual(['a', 'd'])
  })
  it('tiles and the age buckets', () => {
    const t = slowTiles(filterSlow(rows, DEFAULT_INSIGHTS), 614.2)
    expect(t).toMatchObject({ dormant: 2, slow: 1, stockValueCents: 61420 })
    expect(t.capital).toEqual({ cents: 77238, unknown: 1 })
    expect(t.share).toBe(125.8)
    const a = ageBuckets(rows)
    expect(a.total).toBe(24)
    expect(a.parts.map((p) => p.units)).toEqual([10, 0, 5, 9])
  })
})

describe('write-offs', () => {
  it('adds units per fiscal reason from the note', () => {
    const r = writeOffByReason([
      { id: '1', change: -2, notes: '[DAMAGE] wet', reason: 'WRITE_OFF', createdAt: '' },
      { id: '2', change: -3, notes: '[DAMAGE]', reason: 'WRITE_OFF', createdAt: '' },
      { id: '3', change: -1, notes: 'no pick', reason: 'WRITE_OFF', createdAt: '' },
    ])
    expect(r.units).toBe(6)
    expect(r.bars[0]).toEqual({ id: 'DAMAGE', label: 'Damage (danneggiamento)', units: 5 })
    expect(r.bars[1]!.label).toBe('No reason given')
  })
  it('offers own warehouses only (never Amazon FBA), IT-MAIN first, and sends absolute + expected', () => {
    const lv = (code: string, type: string, quantity: number, reserved = 0): ApiLevel => ({ quantity, reserved, available: quantity - reserved, location: { id: code, code, name: code, type } })
    const places = writeOffPlaces([lv('AMZ-DE', 'AMAZON_FBA', 40), lv('IT-RICCIONE', 'WAREHOUSE', 9), lv('IT-MAIN', 'WAREHOUSE', 6, 2), lv('EMPTY', 'WAREHOUSE', 0)])
    expect(places.map((p) => p.code)).toEqual(['IT-MAIN', 'IT-RICCIONE'])
    expect(writeOffHeld(places[0]!, 5)).toBe('Only 4 free at IT-MAIN (2 reserved).')
    expect(writeOffHeld(places[0]!, 0)).toMatch(/whole number/)
    expect(writeOffHeld(places[0]!, 2)).toBeNull()
    expect(writeOffBody('p1', places[0]!, 2, 'DETERIORATION', ' visor scratched ')).toEqual({
      productId: 'p1', locationId: 'IT-MAIN', value: 4, expected: 6, reason: 'WRITE_OFF', notes: '[DETERIORATION] visor scratched',
    })
  })
})
