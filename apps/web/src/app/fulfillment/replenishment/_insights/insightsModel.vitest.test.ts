import { describe, expect, it } from 'vitest'
import {
  abcView, cannibalRows, eoqCsv, eoqNote, eoqRows, filterEoq, newListingChoices, newListingWords, recomputeWords, unitEuros,
  type EoqAnswer, type EoqRecommendation, jumpRows,
} from './insightsModel'

function rec(over: Partial<EoqRecommendation> & { sku: string }): EoqRecommendation {
  return {
    stockLevelId: `sl-${over.sku}`, productId: `p-${over.sku}`, name: over.sku, thumbnailUrl: null,
    location: { id: 'l1', code: 'IT-MAIN', name: 'Main' }, currentReorderQuantity: 50,
    inputs: { unitsSoldInWindow: 90, annualDemand: 365, costCents: 3450, orderCostCents: 2500, carryingPct: 0.25 },
    recommendation: { eoq: 48, rop: 20, safetyStock: 5 },
    ...over,
  }
}

describe('ABC', () => {
  it('counts and shares; the day on the Rome calendar', () => {
    const v = abcView({ snapshotAt: '2026-12-07T23:30:00Z', productsClassified: 214, counts: { A: 31, B: 58, C: 96, D: 29 } })
    expect(v?.classes.map(c => [c.cls, c.count, c.share])).toEqual([['A', 31, 14], ['B', 58, 27], ['C', 96, 45], ['D', 29, 14]])
    expect(v?.at).toBe('Tue 8 Dec')
  })
  it('nothing classified → null (the "No ABC classes yet" state)', () => {
    expect(abcView({ snapshotAt: null, productsClassified: 0, counts: { A: 0, B: 0, C: 0, D: 0 } })).toBeNull()
    expect(abcView(null)).toBeNull()
  })
  it('the recompute answer in words', () => {
    expect(recomputeWords({ windowDays: 90, totals: { skusInA: 31, skusInB: 58, skusInC: 96, skusInD: 29 } })).toBe('ABC classes recomputed over 90 days: A 31 · B 58 · C 96 · D 29.')
  })
})

describe('EOQ', () => {
  it('the note: OK within 10 %, Differs, Not set, No sales', () => {
    expect(eoqNote(rec({ sku: 'a', currentReorderQuantity: 50 }))).toBe('ok')
    expect(eoqNote(rec({ sku: 'a', currentReorderQuantity: 120 }))).toBe('differs')
    expect(eoqNote(rec({ sku: 'a', currentReorderQuantity: null }))).toBe('not-set')
    expect(eoqNote(rec({ sku: 'a', recommendation: { eoq: null, rop: null, safetyStock: 0 } }))).toBe('no-sales')
  })
  it('rows as the server gives them; a broken answer is a failed read', () => {
    const answer: EoqAnswer = { windowDays: 90, recommendations: [rec({ sku: 'GALE-JKT-BLK-M' }), rec({ sku: 'MOSS-KEY', inputs: { unitsSoldInWindow: 0, annualDemand: 0, costCents: 0, orderCostCents: 2500, carryingPct: 0.25 }, recommendation: { eoq: null, rop: null, safetyStock: 0 } })] }
    const rows = eoqRows(answer)!
    expect(rows[0]).toMatchObject({ yearlyUnits: 365, orderCostCents: 2500, unitCostCents: 3450, eoq: 48, reorderNow: 50, note: 'ok', place: 'IT-MAIN' })
    expect(rows[1].unitCostCents).toBeNull()
    expect(eoqRows({ error: 'x' } as unknown as EoqAnswer)).toBeNull()
    expect(filterEoq(rows, { q: 'gale', notes: [] })).toHaveLength(1)
    expect(filterEoq(rows, { q: '', notes: ['no-sales'] }).map(r => r.sku)).toEqual(['MOSS-KEY'])
    expect(eoqCsv(rows).split('\n')[1]).toBe('GALE-JKT-BLK-M,GALE-JKT-BLK-M,IT-MAIN,365,25.00,34.50,48,50,OK')
    expect(unitEuros(310)).toBe('€3.10')
    expect(unitEuros(null)).toBe('—')
  })
  it('new-listing choices: the SKUs with no sales, one per product', () => {
    const rows = eoqRows({ windowDays: 90, recommendations: [rec({ sku: 'B' }), rec({ sku: 'A', recommendation: { eoq: null, rop: null, safetyStock: 0 } })] })
    expect(newListingChoices(rows)).toEqual([{ productId: 'p-A', sku: 'A' }])
  })
})

describe('cannibalization and a new listing', () => {
  it('one row per pair, the strength as the server measured it', () => {
    expect(cannibalRows({ findings: [{ newSku: 'GALE-JKT-GRY-M', newProductId: null, launchDay: '2026-11-03T00:00:00Z', candidates: [{ sku: 'GALE-JKT-BLK-M', velocityDeltaPercent: -42.2, preVelocityPerDay: 2, postVelocityPerDay: 1 }] }] }))
      .toEqual([{ id: 'GALE-JKT-GRY-M>GALE-JKT-BLK-M', grew: 'GALE-JKT-GRY-M', shrank: 'GALE-JKT-BLK-M', strength: '−42 %', since: 'Nov 2026' }])
    expect(cannibalRows(null)).toBeNull()
  })
  it('first 30 days ≈ units; nothing to compare → "Not measured yet"', () => {
    expect(newListingWords({ sku: 'X', comparableCount: 2, estimatedVelocityPerDay: 0.6, windowDays: 30, comparables: [{ sku: 'A', velocityPerDay: 1 }, { sku: 'B', velocityPerDay: 0.2 }] }))
      .toEqual({ like: 'A, B', first30: '≈ 18 units' })
    expect(newListingWords({ sku: 'X', comparableCount: 0, estimatedVelocityPerDay: null, windowDays: 30, comparables: [] })?.first30).toBe('Not measured yet')
  })
})

describe('sales jumps', () => {
  it('a row says how fast now and before, and where', () => {
    const jumps = [{ productId: 'p', sku: 'GALE-M', name: 'Jacket M', channel: 'AMAZON', marketplace: 'IT', perDayNow: 4, perDayBefore: 0.933, ratio: 4.286 }, { productId: 'q', sku: 'BOOT', name: 'Boot', channel: 'SHOPIFY', marketplace: 'GLOBAL', perDayNow: 1.25, perDayBefore: 0.6, ratio: 2.08 }]
    expect(jumpRows({ total: 2, jumps })).toEqual([
      { id: 'GALE-M:AMAZON:IT', sku: 'GALE-M', name: 'Jacket M', where: 'Amazon IT', speed: '4 a day, was 0.9', times: '×4.3' },
      { id: 'BOOT:SHOPIFY:GLOBAL', sku: 'BOOT', name: 'Boot', where: 'Shopify', speed: '1.3 a day, was 0.6', times: '×2.1' },
    ])
  })
  it('not read is not "none found"', () => {
    expect(jumpRows(null)).toBeNull()
    expect(jumpRows({} as never)).toBeNull()
    expect(jumpRows({ total: 0, jumps: [] })).toEqual([])
  })
})
