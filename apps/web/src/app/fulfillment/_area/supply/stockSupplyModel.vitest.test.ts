/**
 * FBA v3 FW-6 — the Stock › Overview supply status (board X05), pure parts: the reads, the filter in the address, the
 * Status chip, a row's cell (a family = its worst size), the filter on the page and the desk chip's number.
 */
import { describe, expect, it } from 'vitest'
import type { SupplyLevel, SupplyStatus, SupplyWhich } from '@nexus/shared/supply-status'
import {
  NEUTRAL, deskCount, familyUrl, familyWorst, filterFromValues, filterSupplyRows, filterValues, idChunks, ladderSummary,
  neededIds, parseSupplyFilter, rowSupplyView, sizeName, supplyCountsUrl, supplyDimensionOptions, supplyFiltersOn,
  supplyIdsUrl, toggleLevel, unreadFamilies, withSupplyFilter, withoutSupplyFilter,
  type FamilyMember, type SupplyReadState, type SupplyRow,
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

const read = (statuses: SupplyStatus[], members: SupplyReadState['members'] = {}, flags: Partial<SupplyReadState> = {}): SupplyReadState => ({
  statuses: new Map(statuses.map((s) => [s.productId, s])), members, loading: false, failed: false, ...flags,
})

const jacket: FamilyMember[] = ['S', 'M', 'L', 'XL', 'XXL'].map((size) => ({ productId: `j-${size}`, sku: `GALE-JKT-BLK-${size}`, size }))

describe('the reads', () => {
  it('batches the ids, once each, sorted, at most 200 a read', () => {
    const ids = Array.from({ length: 450 }, (_, i) => `p${String(i).padStart(3, '0')}`)
    const chunks = idChunks([...ids, 'p001', ''])
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50])
    expect(chunks[0][0]).toBe('p000')
  })
  it('asks the supply list by ids, the counts with the Where filter only, and a family by its parent', () => {
    expect(supplyIdsUrl(['a', 'b c'])).toBe('/api/fulfillment/supply?ids=a,b%20c&pageSize=2')
    expect(supplyCountsUrl(null)).toBe('/api/fulfillment/supply?pageSize=1')
    expect(supplyCountsUrl('FBA')).toBe('/api/fulfillment/supply?pageSize=1&where=FBA')
    expect(familyUrl('fam 1')).toBe('/api/stock/products?parentId=fam%201&pageSize=200')
  })
  it('needs the rows’ own products and every read family’s sizes; a family not read is asked once', () => {
    const rows = [row('fam', 'parent'), row('j-M', 'child'), row('solo')]
    expect(unreadFamilies(rows, {})).toEqual(['fam'])
    expect(unreadFamilies(rows, { fam: jacket })).toEqual([])
    expect(unreadFamilies(rows, { fam: null })).toEqual(['fam'])
    expect(neededIds(rows, {})).toEqual(['j-M', 'solo'])
    expect(neededIds(rows, { fam: jacket })).toEqual(['j-L', 'j-M', 'j-S', 'j-XL', 'j-XXL', 'solo'])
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
    expect(rowSupplyView(row('solo'), read([]))).toEqual({ kind: 'neutral', ...NEUTRAL.notJudged })
    expect(rowSupplyView(row('pool', 'single', { tags: ['FBM', 'Shared pool'], shared: 27 }), read([])))
      .toEqual({ kind: 'neutral', word: 'Shared', cover: '27 from the pool', note: 'not ours to reorder' })
  })
  it('a family shows its worst size and says which ("worst M · own 9 d")', () => {
    const fam = row('fam', 'parent')
    const view = rowSupplyView(fam, read([status('j-S', 'OK', { own: 40 }), status('j-M', 'LOW', { own: 9 }), status('j-L', 'LOW', { own: 19 })], { fam: jacket }))
    expect(view).toMatchObject({ kind: 'status', cover: 'worst M · own 9 d' })
    expect(view.kind === 'status' && view.status.productId).toBe('j-M')
  })
  it('a family with two or more sizes out says how many, and names the size the next step is for', () => {
    const fam = row('fam', 'parent')
    const view = rowSupplyView(fam, read([status('j-M', 'OUT', { words: 'PO-2662 · 18 Dec' }), status('j-XXL', 'OUT', { words: 'PO-2655 5 d late' }), status('j-S', 'LOW')], { fam: jacket }))
    expect(view).toMatchObject({ kind: 'status', cover: '2 of 5 sizes out', nextWords: 'M: PO-2662 · 18 Dec' })
  })
  it('a family whose sizes are not read yet is loading; a failed read or no judged size is neutral', () => {
    const fam = row('fam', 'parent')
    expect(rowSupplyView(fam, read([]))).toEqual({ kind: 'loading' })
    expect(rowSupplyView(fam, read([], { fam: null }))).toEqual({ kind: 'neutral', ...NEUTRAL.familyUnread })
    expect(rowSupplyView(fam, read([], { fam: jacket }))).toEqual({ kind: 'neutral', ...NEUTRAL.noSizes })
  })
  it('the worst size: worst level, then the shortest cover, then the SKU', () => {
    const w = familyWorst(jacket, new Map([status('j-S', 'CRITICAL', { own: 3 }), status('j-L', 'CRITICAL', { own: 2 }), status('j-M', 'OVER', { own: 300 })].map((s) => [s.productId, s])))
    expect(w?.member.size).toBe('L')
    expect(w?.judged).toBe(3)
    expect(familyWorst(jacket, new Map())).toBeNull()
  })
  it('names a size by its SKU under the family, else its own SKU', () => {
    expect(sizeName('GALE-JKT-BLK-M', 'GALE-JKT-BLK')).toBe('M')
    expect(sizeName('OTHER-1', 'GALE-JKT-BLK')).toBe('OTHER-1')
  })
})

describe('the filter on the page', () => {
  const rows = [row('fam', 'parent'), row('j-M', 'child'), row('solo'), row('none')]
  const state = read([status('j-M', 'LOW'), status('j-S', 'OUT', { which: 'BOTH' }), status('solo', 'OK')], { fam: jacket })
  it('keeps every row when off', () => {
    expect(filterSupplyRows(rows, { levels: [], where: null }, state)).toBe(rows)
  })
  it('keeps a family when one size matches, a size or product by its own status; no status never matches', () => {
    expect(filterSupplyRows(rows, { levels: ['LOW'], where: null }, state).map((r) => r.productId)).toEqual(['fam', 'j-M'])
    expect(filterSupplyRows(rows, { levels: ['OK'], where: null }, state).map((r) => r.productId)).toEqual(['solo'])
    expect(filterSupplyRows(rows, { levels: [], where: 'BOTH' }, state).map((r) => r.productId)).toEqual(['fam'])
  })
})

describe('the ladder bar and the desk chip', () => {
  it('says the total, the scope, the Out share and the at-risk count', () => {
    expect(ladderSummary({ OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 }, null))
      .toEqual({ total: 186, scope: 'own + Amazon', out: '14 out (8 %)', atRisk: '23 critical or out' })
    expect(ladderSummary({ OK: 3 }, 'FBA')).toEqual({ total: 3, scope: 'Amazon FBA', out: null, atRisk: null })
  })
  it('"Supply desk N" counts Out and Critical; nothing before the counts are read', () => {
    expect(deskCount({ OUT: 14, CRITICAL: 9, LOW: 21 })).toBe(23)
    expect(deskCount(null)).toBeNull()
  })
})
