/**
 * FBA v3 FW-6 — the Stock › Overview supply status (board X05), pure parts: the reads, the filter in the address, the
 * Status chip, a row's cell (a family = its worst size), the filter on the page and the desk chip's number.
 */
import { describe, expect, it } from 'vitest'
import { sharePercents } from '@/design-system/charts/stage-bar'
import { familyWorst, type SupplyLevel, type SupplyStatus, type SupplyWhich } from '@nexus/shared/supply-status'
import {
  NEUTRAL, STOCK_IDS_MAX, deskCount, familiesUrl, familyIds, filterFromValues, filterValues, idChunks, ladderSummary,
  matchNote, neededIds, parseSupplyFilter, rowSupplyView, sizeName, stockIdsParam, supplyCountsUrl, supplyCsvWords,
  supplyDimensionOptions, supplyFiltersOn, supplyIdsUrl, supplyMatchUrl, toggleLevel, withSupplyFilter, withoutSupplyFilter,
  type SupplyFamily, type SupplyReadState, type SupplyRow,
} from './stockSupplyModel'

function status(productId: string, level: SupplyLevel, opts: { which?: SupplyWhich; own?: number | null; words?: string; sku?: string } = {}): SupplyStatus {
  const lane = { lane: 'OWN' as const, level, rule: 'r', basis: 'COVER' as const, units: level === 'OUT' ? 0 : 9, coverDays: opts.own ?? (level === 'OUT' ? 0 : 9), leadTimeDays: 10, speed: 1 }
  return {
    productId, sku: opts.sku ?? productId, name: null, level, rule: 'r',
    where: { which: opts.which ?? 'OWN', own: lane, fba: null },
    coverDays: { own: lane.coverDays, fba: null },
    next: { words: opts.words ?? 'Draft PO · 60', page: 'replenishment', href: `/fulfillment/replenishment?sku=${productId}`, waits: false, late: false },
    pipeline: {
      po: { onOrderUnits: 0, draftUnits: 0, first: null },
      inbound: { units: 0, first: null },
      fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null },
    },
    ads: null,
  }
}

const row = (productId: string, kind: SupplyRow['kind'] = 'single', extra: Partial<SupplyRow> = {}): SupplyRow => ({
  id: `${productId}:L1`, kind, productId, sku: productId.toUpperCase(), sizes: kind === 'parent' ? 5 : 0, shared: null, tags: [], ...extra,
})

const read = (statuses: SupplyStatus[], families: SupplyReadState['families'] = {}, flags: Partial<SupplyReadState> = {}): SupplyReadState => ({
  statuses: new Map(statuses.map((s) => [s.productId, s])), families, loading: false, failed: false, ...flags,
})

/** The GALE jacket's sizes; the family as the server judges it (shared familyWorst, FB-3b). */
const size = (s: string, level: SupplyLevel, opts: Parameters<typeof status>[2] = {}) => status(`j-${s}`, level, { sku: `GALE-JKT-BLK-${s}`, ...opts })
const family = (parentId: string, sizes: SupplyStatus[]): SupplyFamily => ({ parentId, ...familyWorst(sizes) })
const fam = (kind: SupplyRow['kind'] = 'parent') => row('fam', kind, { sku: 'GALE-JKT-BLK' })

describe('the reads', () => {
  it('batches the ids, once each, sorted, at most 200 a read', () => {
    const ids = Array.from({ length: 450 }, (_, i) => `p${String(i).padStart(3, '0')}`)
    const chunks = idChunks([...ids, 'p001', ''])
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50])
    expect(chunks[0][0]).toBe('p000')
  })
  it('asks the supply list by ids, the counts with the Where filter only, and the families in one parentIds= read', () => {
    expect(supplyIdsUrl(['a', 'b c'])).toBe('/api/fulfillment/supply?ids=a,b%20c&pageSize=2')
    expect(supplyCountsUrl(null)).toBe('/api/fulfillment/supply?pageSize=1')
    expect(supplyCountsUrl('FBA')).toBe('/api/fulfillment/supply?pageSize=1&where=FBA')
    expect(familiesUrl(['fam 1', 'fam2'])).toBe('/api/fulfillment/supply?parentIds=fam%201,fam2&pageSize=1')
  })
  it('asks for the page’s families once each; needs the rows’ own products and each read family’s worst size', () => {
    const rows = [fam(), row('j-M', 'child'), row('solo'), fam()]
    expect(familyIds(rows)).toEqual(['fam'])
    expect(neededIds(rows, {})).toEqual(['j-M', 'solo'])
    expect(neededIds(rows, { fam: family('fam', [size('S', 'OK'), size('L', 'OUT')]) })).toEqual(['j-L', 'j-M', 'solo'])
    expect(neededIds(rows, { fam: null })).toEqual(['j-M', 'solo'])
  })
})

describe('the filter in the address', () => {
  it('reads supply= and supplyWhere=, ignoring words it does not know', () => {
    expect(parseSupplyFilter('supply=low,OUT,nope&supplyWhere=fba')).toEqual({ levels: ['OUT', 'LOW'], where: 'FBA' })
    expect(parseSupplyFilter('q=x')).toEqual({ levels: [], where: null })
  })
  it('writes the filter in ladder order, back to page 1, and drops the old stock status filter', () => {
    expect(withSupplyFilter('q=gale&status=LOW&page=3&product=X', { levels: ['LOW', 'OUT'], where: 'OWN' }))
      .toBe('q=gale&product=X&supply=OUT%2CLOW&supplyWhere=OWN')
    expect(withSupplyFilter('supply=OUT&q=a', { levels: [], where: null })).toBe('q=a')
    expect(withoutSupplyFilter('supply=OUT&supplyWhere=FBA&q=a')).toBe('q=a')
  })
  it('counts as one filter; a ladder part toggles; null clears the levels', () => {
    expect(supplyFiltersOn({ levels: [], where: null })).toBe(0)
    expect(supplyFiltersOn({ levels: ['OUT', 'LOW'], where: 'OWN' })).toBe(1)
    expect(toggleLevel({ levels: ['OUT'], where: null }, 'LOW')).toEqual({ levels: ['OUT', 'LOW'], where: null })
    expect(toggleLevel({ levels: ['OUT', 'LOW'], where: null }, 'OUT')).toEqual({ levels: ['LOW'], where: null })
    expect(toggleLevel({ levels: ['OUT'], where: 'FBA' }, null)).toEqual({ levels: [], where: 'FBA' })
  })
})

describe('the Status chip', () => {
  it('offers the five ladder words (with their counts) and Where own / FBA / both', () => {
    const opts = supplyDimensionOptions({ OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 })
    expect(opts.map((o) => o.label)).toEqual(['Out', 'Critical', 'Low', 'OK', 'Over', 'Where: own', 'Where: Amazon FBA', 'Where: both'])
    expect(opts[0]).toMatchObject({ value: 'OUT', count: 14 })
    expect(supplyDimensionOptions(null)[0]).not.toHaveProperty('count')
  })
  it('round-trips the ticks; Where is one pick, the newest tick wins', () => {
    expect(filterValues({ levels: ['OUT'], where: 'BOTH' })).toEqual(['OUT', 'where:BOTH'])
    expect(filterFromValues(['LOW', 'where:OWN'], { levels: [], where: null })).toEqual({ levels: ['LOW'], where: 'OWN' })
    expect(filterFromValues(['where:OWN', 'where:FBA'], { levels: [], where: 'OWN' })).toEqual({ levels: [], where: 'FBA' })
  })
})

describe('a row’s cell', () => {
  it('shows a product’s own status, loading while the first read runs, the neutral word when none', () => {
    const s = status('solo', 'LOW')
    expect(rowSupplyView(row('solo'), read([s]))).toEqual({ kind: 'status', status: s })
    expect(rowSupplyView(row('solo'), read([], {}, { loading: true }))).toEqual({ kind: 'loading' })
    expect(rowSupplyView(row('solo'), read([], {}, { failed: true }))).toEqual({ kind: 'neutral', ...NEUTRAL.notRead })
    // Other products are read already: one the server did not answer for is "not read", never "not judged".
    const others = { answered: new Set(['other']) }
    expect(rowSupplyView(row('solo'), read([status('other', 'OK')], {}, others))).toEqual({ kind: 'loading' })
    expect(rowSupplyView(row('solo'), read([status('other', 'OK')], {}, { ...others, failed: true }))).toEqual({ kind: 'neutral', ...NEUTRAL.notRead })
    expect(rowSupplyView(row('other'), read([], {}, { ...others, failed: true }))).toEqual({ kind: 'neutral', ...NEUTRAL.notJudged })
    expect(rowSupplyView(row('solo'), read([]))).toEqual({ kind: 'neutral', ...NEUTRAL.notJudged })
    expect(rowSupplyView(row('pool', 'single', { tags: ['FBM', 'Shared pool'], shared: 27 }), read([])))
      .toEqual({ kind: 'neutral', word: 'Shared', cover: '27 from the pool', note: 'not ours to reorder' })
  })
  it('a family shows its worst size and says which ("worst M · own 9 d")', () => {
    const sizes = [size('S', 'OK', { own: 40 }), size('M', 'LOW', { own: 9 }), size('L', 'LOW', { own: 19 })]
    const view = rowSupplyView(fam(), read(sizes, { fam: family('fam', sizes) }))
    expect(view).toMatchObject({ kind: 'status', cover: 'worst M · own 9 d' })
    expect(view.kind === 'status' && view.status.productId).toBe('j-M')
  })
  it('a family with two or more sizes out says how many of its sizes, and names the size the next step is for', () => {
    const sizes = [size('M', 'OUT', { words: 'PO-2662 · 18 Dec' }), size('XXL', 'OUT', { words: 'PO-2655 5 d late', own: 1 }), size('S', 'LOW')]
    // Only 3 of the 5 sizes are judged: the row's 5 sizes win.
    const view = rowSupplyView(fam(), read(sizes, { fam: family('fam', sizes) }))
    expect(view).toMatchObject({ kind: 'status', cover: '2 of 5 sizes out', nextWords: 'M: PO-2662 · 18 Dec' })
  })
  it('a family not read yet, or whose worst size is still being read, is loading; a failed read or no judged size is neutral', () => {
    expect(rowSupplyView(fam(), read([]))).toEqual({ kind: 'loading' })
    const judged = family('fam', [size('M', 'LOW')])
    expect(rowSupplyView(fam(), read([], { fam: judged }))).toEqual({ kind: 'loading' })
    expect(rowSupplyView(fam(), read([], { fam: judged }, { failed: true }))).toEqual({ kind: 'neutral', ...NEUTRAL.notRead })
    expect(rowSupplyView(fam(), read([], { fam: null }))).toEqual({ kind: 'neutral', ...NEUTRAL.familyUnread })
    expect(rowSupplyView(fam(), read([], { fam: family('fam', []) }))).toEqual({ kind: 'neutral', ...NEUTRAL.noSizes })
  })
  it('names a size by its SKU under the family, else its own SKU', () => {
    expect(sizeName('GALE-JKT-BLK-M', 'GALE-JKT-BLK')).toBe('M')
    expect(sizeName('OTHER-1', 'GALE-JKT-BLK')).toBe('OTHER-1')
  })
})

describe('the filter over every product (SK-4b)', () => {
  it('asks supply for the matching ids only when the filter is on, levels in ladder order, Where as given', () => {
    expect(supplyMatchUrl({ levels: [], where: null })).toBeNull()
    expect(supplyMatchUrl({ levels: ['LOW', 'OUT'], where: null })).toBe('/api/fulfillment/supply?idsOnly=1&level=OUT%2CLOW')
    expect(supplyMatchUrl({ levels: [], where: 'FBA' })).toBe('/api/fulfillment/supply?idsOnly=1&where=FBA')
  })
  it('hands the Stock read the first 200 ids, worst first, and says so when more matched', () => {
    const ids = Array.from({ length: 250 }, (_, i) => `p${i}`)
    expect(stockIdsParam({ ids, total: 250, capped: false }).split(',')).toHaveLength(STOCK_IDS_MAX)
    expect(stockIdsParam({ ids: ['a', 'b'], total: 2, capped: false })).toBe('a,b')
    expect(matchNote({ ids: ['a'], total: 1, capped: false })).toBeNull()
    expect(matchNote({ ids, total: 6200, capped: true })).toBe('Supply status shows the first 200 of 6,200 matching SKUs, worst first: narrow the filter to see the rest.')
  })
})

describe('the Export CSV words', () => {
  it('the level (with a family’s cover), the neutral word, nothing while read', () => {
    expect(supplyCsvWords(rowSupplyView(row('solo'), read([status('solo', 'LOW')])))).toBe('Low')
    expect(supplyCsvWords(rowSupplyView(row('none'), read([])))).toBe(NEUTRAL.notJudged.word)
    expect(supplyCsvWords({ kind: 'loading' })).toBe('')
    const sizes = [size('M', 'OUT'), size('S', 'OUT'), size('L', 'OK')]
    expect(supplyCsvWords(rowSupplyView(fam(), read(sizes, { fam: family('fam', sizes) })))).toMatch(/^Out · 2 of 5 sizes out$/)
  })
})

describe('the ladder bar and the desk chip', () => {
  it('says the total, the scope, the Out share and the at-risk count', () => {
    expect(ladderSummary({ OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 }, null))
      .toEqual({ total: 186, scope: 'own + Amazon', out: '14 out (8 %)', atRisk: '23 critical or out' })
    // 31.4 %: the chip under it takes the missing point (32 %), and this line says the same.
    const counts = { OUT: 364, CRITICAL: 0, LOW: 190, OK: 547, OVER: 58 }
    expect(ladderSummary(counts, null).out).toBe(`364 out (${sharePercents(Object.values(counts))[0]} %)`)
    expect(ladderSummary({ OK: 3 }, 'FBA')).toEqual({ total: 3, scope: 'Amazon FBA', out: null, atRisk: null })
  })
  it('"Supply desk N" counts Out and Critical; nothing before the counts are read', () => {
    expect(deskCount({ OUT: 14, CRITICAL: 9, LOW: 21 })).toBe(23)
    expect(deskCount(null)).toBeNull()
  })
})
