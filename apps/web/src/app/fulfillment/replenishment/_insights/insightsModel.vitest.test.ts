import { describe, expect, it } from 'vitest'
import {
  abcView, cannibalRows, eoqCsv, eoqNote, eoqRows, filterEoq, newListingChoices, newListingWords, recomputeWords, unitEuros,
  type EoqAnswer, type EoqRecommendation, type Steadiness, type SteadinessAnswer, jumpRows, fallRows, insightsQuery, parseInsights, qtyWords, steadyOf, steadyWords, xyzMatrix, xyzRule,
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
    expect(eoqCsv(rows).split('\n')[1]).toBe('GALE-JKT-BLK-M,GALE-JKT-BLK-M,IT-MAIN,365,25.00,34.50,48,50,OK,,')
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

describe('falls in sales', () => {
  it('a row says how fast now and before, how much less, and if nobody could buy it', () => {
    const falls = [{ productId: 'p', sku: 'GALE-M', name: 'Jacket M', channel: 'AMAZON', marketplace: 'IT', perDayNow: 1, perDayBefore: 4, out: false }, { productId: 'q', sku: 'BOOT', name: 'Boot', channel: 'SHOPIFY', marketplace: 'GLOBAL', perDayNow: 0, perDayBefore: 1.3, out: true }]
    expect(fallRows({ total: 2, falls, upTo: '2026-12-26' })).toEqual([
      { id: 'GALE-M:AMAZON:IT', sku: 'GALE-M', name: 'Jacket M', where: 'Amazon IT', speed: '1 a day, was 4', down: '−75 %', out: false },
      { id: 'BOOT:SHOPIFY:GLOBAL', sku: 'BOOT', name: 'Boot', where: 'Shopify', speed: '0 a day, was 1.3', down: '−100 %', out: true },
    ])
    expect([fallRows(null), fallRows({} as never)]).toEqual([null, null])
  })
})

describe('ABC × XYZ', () => {
  const s = (productId: string, abc: string | null, xyz: Steadiness['xyz'], weeks = 13): Steadiness => ({ productId, abc, xyz, cv: xyz ? { X: 0.2, Y: 0.7, Z: 2 }[xyz] : null, weeks, perWeek: 1 })
  const body: SteadinessAnswer = { upTo: '2026-12-26', weeks: 13, minWeeks: 8, xMax: 0.5, yMax: 1, items: [s('p-A1', 'A', 'X'), s('p-A2', 'A', 'X'), s('p-C', 'C', 'Z'), s('p-D', 'D', null, 0), s('p-new', null, null, 5), s('p-no', null, 'Y')] }
  it('🔴 counts each SKU once, and says why the others stand in no cell', () => {
    const m = xyzMatrix(body)
    expect([m.counts.AX, m.counts.CZ, m.counts.BY, m.placed]).toEqual([2, 1, 0, 3])
    expect(m.rest).toBe('In no cell: 1 did not sell in this time, 1 sells for less than 8 weeks, 1 has no class A, B or C yet.')
    expect(xyzRule(body)).toContain('over 13 weeks up to Sat 26 Dec and all channels: X up to 0.5, Y up to 1, Z above. A SKU needs 8 weeks of sales.')
  })
  it('🔴 a cell filters the order sizes; the filters stand in the address, and what else is there stays', () => {
    const rows = eoqRows({ windowDays: 90, recommendations: [rec({ sku: 'A1' }), rec({ sku: 'C' }), rec({ sku: 'D' })] }, null, steadyOf(body))!
    expect(rows.map(r => [r.cell, steadyWords(r.steady)])).toEqual([['AX', 'X · 0.20'], ['CZ', 'Z · 2.00'], [null, '—']])
    expect(filterEoq(rows, { q: '', notes: [], cells: ['AX'] }).map(r => r.sku)).toEqual(['A1'])
    expect(filterEoq(rows, { q: '', notes: [], cells: [] })).toHaveLength(3)
    const query = insightsQuery({ q: ' gale ', notes: ['differs'], cells: ['CZ', 'AX'] }, 'sku=GALE-M&note=ok')
    expect(query).toBe('sku=GALE-M&note=differs&q=gale&class=AX,CZ')
    expect(parseInsights(query)).toEqual({ q: 'gale', notes: ['differs'], cells: ['AX', 'CZ'] })
    expect(parseInsights('class=AX,QQ,AX&note=nonsense')).toEqual({ q: '', notes: [], cells: ['AX'] })
    expect(insightsQuery({ q: '', notes: [], cells: [] }, query)).toBe('sku=GALE-M')
  })
})

describe('"Use as reorder qty"', () => {
  it('🔴 the list shows the reorder quantity of the settings, one per SKU, and says old → new and "all its places"', () => {
    const other = { ...rec({ sku: 'A' }), stockLevelId: 'sl-2', location: { id: 'l2', code: 'SHOP', name: 'Shop' }, recommendation: { eoq: 12, rop: null, safetyStock: 0 } }
    const rows = eoqRows({ windowDays: 90, recommendations: [rec({ sku: 'A', currentReorderQuantity: 999 }), other] }, new Map([['p-A', { reorderQuantity: 24 }]]))!
    expect(rows.map(r => [r.reorderNow, r.note])).toEqual([[24, 'differs'], [24, 'differs']])
    const w = qtyWords(rows[0]!, 24, rows)
    expect(w.change).toBe('24 → 48')
    expect(w.text).toContain('It counts for A in all its places')
    expect(w.others).toBe('This size is worked out for IT-MAIN. For SHOP it is 12.')
    expect(qtyWords(rows[0]!, null, [rows[0]!])).toMatchObject({ change: 'Not set → 48', others: null })
    // The settings are read and this SKU has none: "Not set", not the number of the old Stock page.
    expect(eoqRows({ windowDays: 90, recommendations: [rec({ sku: 'A' })] }, new Map())![0]).toMatchObject({ reorderNow: null, note: 'not-set' })
  })
})
