import { describe, expect, it } from 'vitest'
import { countedRows, scopeVerdict, type VerdictRow } from './readiness-verdict.js'
import type { MissingReadinessField } from './readiness-model.js'

/** The words of one dot. Pure: made-up rows, no database. */
const IT = { channel: 'EBAY', market: 'IT' }
const entry = (over: Partial<MissingReadinessField>): MissingReadinessField => ({ productId: 'p', field: 'brand', label: 'Brand', reason: 'Brand is required by eBay · IT', ...over })
const brand = entry({ requiredEmpty: true, blocks: true })
const row = (n: number, missing: MissingReadinessField[] = [], over: Partial<VerdictRow> = {}): VerdictRow =>
  ({ productId: `p${n}`, sku: `SKU-${n}`, channel: 'EBAY', aliasId: null, state: missing.some(m => m.blocks) ? 'blocked' : missing.length ? 'warn' : 'ready', standing: 'listed', note: null, missing, ...over })
const rows = (total: number, bad: Record<number, MissingReadinessField[]>) => Array.from({ length: total }, (_, i) => row(i + 1, bad[i + 1] ?? []))

describe('blocked', () => {
  it('says how many, why and where, and which row to open (the approved picture)', () => {
    expect(scopeVerdict(rows(21, { 7: [brand] }), IT, 'blocked', 'it')).toEqual({
      summary: '1 of 21 products blocked: Brand is required by eBay Italy',
      headline: '1 of 21 products cannot go out.',
      details: ['The other 20 have no blocking problem.'],
      items: [{ productId: 'p7', sku: 'SKU-7', field: 'brand', label: 'Brand', text: 'Brand is empty. eBay Italy requires it.', imageUrl: null }],
      more: 0,
      show: { aliasId: null, rows: [{ productId: 'p7', fields: ['brand'] }] },
    })
  })
  it('names the reason most products share, counts the others, and names three products', () => {
    const size = entry({ field: 'size', label: 'Size', requiredEmpty: true, blocks: true })
    const verdict = scopeVerdict(rows(6, { 1: [size], 2: [brand, size], 3: [size], 4: [size], 5: [entry({ field: 'title', label: 'Title', reason: '"Title" is 84 characters', blocks: true })] }), IT, 'blocked', 'it')
    expect(verdict.summary).toBe('5 of 6 products blocked: Size is required by eBay Italy and 2 more reasons')
    expect(verdict.items).toHaveLength(3)
    expect(verdict.more).toBe(2)
    expect(verdict.show!.rows).toHaveLength(5)
    expect(verdict.details).toEqual(['The other one has no blocking problem.'])
  })
  it('a warning on another product is not a reason, and not a row to open', () => {
    const verdict = scopeVerdict(rows(3, { 1: [brand], 2: [entry({ field: 'season', label: 'Season', reason: 'not on the list' })] }), IT, 'blocked', 'it')
    expect(verdict.summary).toBe('1 of 3 products blocked: Brand is required by eBay Italy')
    expect(verdict.show!.rows.map(r => r.productId)).toEqual(['p1'])
  })
  it('a set-up problem: the button says the fact, the card says what to do about it', () => {
    const category = entry({ field: '__category', label: 'Channel requirements', kind: 'category-unset', blocks: true, reason: 'No eBay category is chosen for eBay · DE. Choose one in Categories.' })
    const verdict = scopeVerdict(rows(2, { 1: [category, brand], 2: [category] }), IT, 'blocked', 'it')
    expect(verdict.summary).toBe('All 2 products blocked: No eBay category is chosen for eBay · DE and 1 more reason')
    expect(verdict.items[0].text).toBe('No eBay category is chosen for eBay · DE. Choose one in Categories.')
  })
  it('a variation check says itself what it is about: no field name in front', () => {
    const axis = entry({ field: 'variation_theme', label: 'Variation theme', kind: 'attribute-unbound', blocks: true, reason: 'Color: choose an Etsy variation property for it in Variations.' })
    expect(scopeVerdict(rows(2, { 1: [axis] }), { channel: 'ETSY', market: 'GLOBAL' }, 'blocked', 'en').summary).toBe('1 of 2 products blocked: Color: choose an Etsy variation property for it in Variations')
  })
  it('one product alone has no "1 of 1"; all of them say so', () => {
    expect(scopeVerdict(rows(1, { 1: [brand] }), IT, 'blocked', 'it')).toMatchObject({ summary: 'Blocked: Brand is required by eBay Italy', headline: 'This product cannot go out.', details: [] })
    expect(scopeVerdict(rows(2, { 1: [brand], 2: [brand] }), IT, 'blocked', 'it')).toMatchObject({ summary: 'All 2 products blocked: Brand is required by eBay Italy', headline: 'None of the 2 products can go out.', details: [] })
  })
  it('on the Shared product it names who asks for the value', () => {
    const shared = { channel: null, market: null }
    expect(scopeVerdict([row(1, [entry({ requiredEmpty: true, blocks: true, requiredBy: ['Family: Jackets'] })], { channel: null, standing: null }), row(2, [], { channel: null, standing: null, state: 'absent' })], shared, 'blocked', 'it').summary)
      .toBe('1 of 2 products blocked: Brand is required by the product family Jackets')
  })
})

describe('the other answers', () => {
  it('warnings: one warning is one thing to read, however many products share it', () => {
    const text = (label: string, field: string) => entry({ field, label, kind: 'language-fallback', reason: 'de content is missing; showing it fallback.' })
    const verdict = scopeVerdict(rows(3, { 1: [text('Title', 'name'), text('Description', 'description')], 2: [text('Title', 'name')], 3: [text('Title', 'name')] }), { channel: 'AMAZON', market: 'DE' }, 'warn', 'de')
    expect(verdict).toMatchObject({ summary: 'Will publish with 2 warnings', headline: 'All 3 products can go out. Read this first.' })
    expect(verdict.items[0].text).toBe('Title has no German text yet.')
  })
  it('ready, and the variants that are not in the listing', () => {
    expect(scopeVerdict([...rows(3, {}), row(9, [brand], { standing: 'leftOut', state: 'absent' })], IT, 'ready', 'it'))
      .toEqual({ summary: 'Ready', headline: 'All 3 products can go out.', details: ['1 variant is not in this listing.'], items: [], more: 0, show: null })
  })
  it('nothing listed: "Not listed yet", the choice to make first, then what is still to fill', () => {
    const none = { standing: 'notListed', state: 'absent' }
    const setup = entry({ field: 'categoryId', label: 'Channel requirements', kind: 'category-unset', blocks: true, reason: 'No eBay category is chosen for eBay · DE. Choose one in Categories.' })
    const verdict = scopeVerdict([row(1, [setup, entry({ field: 'categoryId', label: 'Category', requiredEmpty: true }), entry({ field: 'name', label: 'Title', requiredEmpty: true })], none), row(2, [entry({ field: 'size', label: 'Size', requiredEmpty: true })], none)], { channel: 'EBAY', market: 'DE' }, 'absent', 'de')
    expect(verdict).toEqual({ summary: 'Not listed yet', headline: 'Not listed on eBay Germany yet.', items: [], more: 0, show: null,
      details: ['No eBay category is chosen for eBay · DE. Choose one in Categories.', 'Still to fill: Title, Size.'] })
  })
  it('an ended listing, a place that could not be opened, and a place nobody checked', () => {
    expect(scopeVerdict([row(1, [], { standing: 'ended', state: 'absent', note: 'Ended — relist it first' })], IT, 'absent', 'it')).toMatchObject({ summary: 'Ended', headline: 'The listing on eBay Italy is ended.', details: ['Ended — relist it first.'] })
    expect(scopeVerdict([row(1, [], { standing: null, state: 'absent', note: 'No active account for this destination.' })], IT, 'absent', 'it')).toMatchObject({ summary: 'Not set up', details: ['No active account for this destination.'] })
    expect(scopeVerdict([], IT, 'notComputed', 'it').summary).toBe('Not checked yet')
  })
  it('a channel that sells everywhere has no country, and the United Kingdom has its name', () => {
    expect(scopeVerdict(rows(1, { 1: [brand] }), { channel: 'SHOPIFY', market: 'GLOBAL' }, 'blocked', 'en').summary).toBe('Blocked: Brand is required by Shopify')
    expect(scopeVerdict(rows(1, { 1: [brand] }), { channel: 'AMAZON', market: 'UK' }, 'blocked', 'en').summary).toBe('Blocked: Brand is required by Amazon United Kingdom')
  })
})

it('only listed rows count; when none is listed, all do; on Shared every row does', () => {
  const listed = row(1), out = row(2, [], { standing: 'leftOut', state: 'absent' }), old = row(3, [], { standing: undefined }), oldAbsent = row(4, [], { standing: undefined, state: 'absent' })
  expect(countedRows([listed, out, old, oldAbsent])).toEqual([listed, old])
  expect(countedRows([out])).toEqual([out])
  const shared = [row(1, [], { channel: null, standing: null, state: 'absent' }), row(2, [brand], { channel: null, standing: null })]
  expect(countedRows(shared)).toEqual(shared)
})
