import { describe, expect, it } from 'vitest'
import { applyMediaOps, type MediaOp } from '@nexus/shared/media-plan'

import { boardOf, familyWords, insertOps, liveOps, moveOps, rowView, skuRow, type BoardRow } from './board'
import { applyLocal, type MediaRead } from './model'
import { placeId, placeLayouts, viewOf, type LiveRow, type PlaceRef, type PlaceRow } from './places'
import { AMAZON, AMAZON_DE, EBAY, OUTLET, SHARED_SETS, SHOP, SKUS, ids, languages, testPlace, testRead } from './testRead'

const at = (read: MediaRead, ref: PlaceRef) => placeLayouts(read, languages).get(placeId(ref)) ?? null
const board = (read: MediaRead, ref: PlaceRef, place: Parameters<typeof boardOf>[2] = null) => boardOf(read, at(read, ref), place)
const show = (row: BoardRow) => row.tiles.map(t => `${t.slot ?? 'none'}=${t.shown}${t.index === null ? '*' : ''}`).join(' ')
const DE: PlaceRef = { key: AMAZON, market: 'DE' }, ALL: PlaceRef = { key: AMAZON, market: null }, SHARED: PlaceRef = { key: null, market: null }

describe('the slot board', () => {
  const read = testRead({ SHARED: SHARED_SETS })
  it('Amazon: a colour\'s own photos, then the Common ones, in the slots buyers get; the version is the place\'s language', () => {
    const it = board(read, ALL)
    expect(it.values.map(show)).toEqual(['MAIN=b1 1=b2 2=b3 3=chart-it* 4=care*', 'MAIN=y1 1=y2 2=chart-it* 3=care*'])
    expect(it.values[0]).toMatchObject({ label: 'Nero', line: '3 sizes', count: '5 of 9 slots', mark: null, from: 'Same as Shared' })
    expect(it.common).toMatchObject({ line: 'Every colour' })
    // The Common photos stand in the columns of the longest colour.
    expect(it.commonStart).toBe(3)
  })
  it('one market alone: its own row says so, shows its language, and goes back to all markets', () => {
    const own = testRead({ SHARED: SHARED_SETS, [AMAZON]: { values: { 'color:yellow': ids('y2') } }, [AMAZON_DE]: { values: { 'color:black': ids('b2') } } }), de = board(own, DE)
    expect(show(de.values[0])).toBe('MAIN=b2 1=chart-de* 2=care*')
    expect(de.values[0]).toMatchObject({ mark: 'Own for DE', from: null, reset: { text: 'Reset to shared', view: viewOf(DE) } })
    expect(de.values[1]).toMatchObject({ mark: null, from: 'Same as All markets', reset: null })
    expect(board(own, ALL).values[1].mark).toBe('Own for Amazon')
  })
  it('safety photos are one set for all Amazon markets: an edit on one market goes to all of them', () => {
    const own = testRead({ SHARED: SHARED_SETS, [AMAZON]: { safety: ids('care') } }), de = board(own, DE)
    expect(de.safety).toMatchObject({ mark: 'Own for Amazon', own: 1, reset: { view: viewOf(ALL) } })
    expect([rowView(DE, de.safety!), rowView(DE, de.values[0])]).toEqual([viewOf(ALL), viewOf(DE)])
  })
  it('eBay and a shop show Common once, not behind each colour; only Amazon has safety slots', () => {
    const ebay = board(read, { key: EBAY, market: null }), shop = board(read, { key: SHOP, market: null })
    expect(ebay.values.map(show)).toEqual(['MAIN=b1 1=b2 2=b3', 'MAIN=y1 1=y2'])
    expect([ebay.safety, shop.safety, ebay.commonStart]).toEqual([null, null, 0])
    expect(ebay.values[0].count).toBe('3 of 12 slots')
    const own = testRead({ SHARED: SHARED_SETS, [OUTLET]: { common: ids('spare') } })
    expect(board(own, { key: OUTLET, market: null }).common.mark).toBe('Own for ①') // the whole name does not fit in the head of a row (03-21)
  })
  it('a photo with no slot left says so', () => {
    const many = Array.from({ length: 10 }, (_, i) => `p${i}`), full = testRead({ SHARED: { common: ids('care'), values: { 'color:black': ids(...many) } } }, many.map(id => ({ ...read.library[0], id, label: id })))
    expect(board(full, ALL).values[0].tiles.slice(-3).map(t => t.slot)).toEqual(['8', null, null])
  })
  it('"New" = buyers do not see it yet; a change on this page is new at once, before the server compared it', () => {
    const rows: PlaceRow[] = SKUS.filter(s => s.startsWith('bk')).map(s => ({ row: `sku:${s}`, label: s, sku: s, productId: s, value: 'color:black', slots: [{ slot: 'MAIN', assetId: 'b1' }, { slot: 'PT01', assetId: 'b2' }] }))
    const live = (row: PlaceRow, second: 'SAME' | 'DIFFERENT'): LiveRow => ({ ...row, error: null, slots: [{ slot: 'MAIN', url: 'u1', match: 'SAME', words: 'Same' }, { slot: 'PT01', url: 'u2', match: second, words: second === 'SAME' ? 'Same' : 'Old photo: spare' }] })
    const place = testPlace({ key: AMAZON, rows, live: rows.map((r, i) => live(r, i === 2 ? 'DIFFERENT' : 'SAME')) })
    // One size of the three shows another photo: the photo is new.
    expect(board(read, ALL, place).values[0].tiles.map(t => t.sale?.match ?? null)).toEqual(['SAME', 'DIFFERENT', null, null, null])
    const moved = applyLocal(read, viewOf(ALL), [{ op: 'move', from: 'value:color:black', to: 'value:color:black', assetId: 'b3', index: 0 }])
    expect(board(moved, ALL, place).values[0].tiles[0].sale).toMatchObject({ match: 'DIFFERENT', words: 'Old photo' })
  })
  it('one size with photos of its own: the slots where it is not as its colour, and the way back', () => {
    const own = testRead({ SHARED: { ...SHARED_SETS, skus: { 'bk-xl': ids('b1', 'fit', 'b3') } } }), b = board(own, ALL), xl = b.skus.find(s => s.productId === 'bk-xl')!
    expect(xl).toMatchObject({ own: true, short: 'XL', label: 'Nero XL' })
    expect(xl.differs.map(x => `${x.index}:${x.tile.shown}`)).toEqual(['1:fit'])
    expect(b.skus.map(s => s.label)).toEqual(['Nero M', 'Nero L', 'Nero XL', 'Giallo M', 'Giallo L', 'Giallo XL'])
    expect(skuRow(own, at(own, ALL), b, 'bk-xl')).toMatchObject({ mark: 'Own for XL', reset: { view: { layer: 'SHARED' } } })
    const m = skuRow(own, at(own, ALL), b, 'bk-m')!
    expect([m.mark, m.from, m.tiles.every(t => t.index === null)]).toEqual([null, 'Same as Nero', true])
  })
  it('sizes that no dictionary knows stand from small to big, not A to Z', () => {
    const read = testRead({ SHARED: SHARED_SETS }), sizes = ['L', 'M', 'S', 'XL', 'XXL'], key = (size: string) => `size:text:${size.toLowerCase()}`
    read.family = { ...read.family, defaultAxis: 'size', valueOrder: { size: sizes.map(key) }, valueLabels: Object.fromEntries(sizes.map(size => [key(size), size])),
      variants: sizes.map(size => ({ productId: size, sku: size, values: { size: key(size) }, included: true })), axes: [{ code: 'size', label: 'size', dictionary: false, values: [] }] }
    const b = boardOf(read, null, null)
    expect(b.values.map(row => row.label)).toEqual(['S', 'M', 'L', 'XL', 'XXL'])
    expect(b.skus.map(sku => sku.label)).toEqual(['S', 'M', 'L', 'XL', 'XXL'])
  })
  it('the row of one size shows what it is sent: a Common photo that also stands in the row of its colour too (03-20)', () => {
    const own = testRead({ SHARED: { common: ids('care', 'b2'), values: { 'color:black': ids('b1', 'b2') }, skus: { 'bk-xl': ids('fit') } } }), b = board(own, ALL), xl = skuRow(own, at(own, ALL), b, 'bk-xl')!
    const sent = at(own, ALL)!.layout as { items: Array<{ productId: string; slots: Record<string, string> }> }
    expect(show(xl)).toBe('MAIN=fit 1=care* 2=b2*'); expect(Object.values(sent.items.find(i => i.productId === 'bk-xl')!.slots)).toEqual(['fit', 'care', 'b2'])
  })
  it('a video has no slot where the channel gets only photos; the photos after it keep the right names (03-20)', () => {
    const clip = { ...read.library[0], id: 'clip', label: 'clip', mediaType: 'VIDEO' }, own = testRead({ SHARED: { common: ids('care'), values: { 'color:black': ids('b1', 'clip', 'b2') }, skus: { 'bk-xl': ids('clip', 'fit') } } }, [clip])
    expect(show(board(own, { key: EBAY, market: null }).values[0])).toBe('MAIN=b1 none=clip 1=b2')
    expect(show(skuRow(own, at(own, ALL), board(own, ALL), 'bk-xl')!)).toBe('none=clip MAIN=fit 1=care*')
    expect(show(board(own, { key: SHOP, market: null }).values[0])).toBe('MAIN=b1 1=clip 2=b2')
  })
  it('a photo with words of another country has no slot here, and says for whom it is (03-5)', () => {
    const own = testRead({ SHARED: { common: ids('care', 'only-fr'), values: { 'color:black': ids('b1') } } }, [{ ...read.library[0], id: 'only-fr', label: 'only-fr', languageTag: 'fr' }]), row = board(own, { key: EBAY, market: null }).common
    expect(row.tiles.map(t => [t.shown, t.slot, t.why])).toEqual([['care', 'MAIN', undefined], ['only-fr', null, 'Only FR']])
  })
  it('says what the product has', () => expect(familyWords(read)).toBe('6 variants · 2 colours · 3 sizes'))
})

describe('edits of the board', () => {
  const read = testRead({ SHARED: SHARED_SETS }), b = board(read, SHARED), [black, yellow] = b.values
  const run = (ops: MediaOp[]) => applyMediaOps({ shared: read.layers[0].plan }, 'SHARED', ops).sets
  it('adds at the slot of the drop, never past the end, and names what is there already', () => {
    expect(insertOps(read, yellow, ['spare', 'y1'], 7)).toEqual({ ops: [{ op: 'insert', set: 'value:color:yellow', assetIds: ['spare'], index: 2 }], added: ['spare'], there: ['y1'] })
    // Another language of a photo in the row is the same photo.
    expect(insertOps(read, b.common, ['chart-de'], 0)).toMatchObject({ ops: [], there: ['chart-de'] })
  })
  it('moves inside a row and to another row; a photo the other row has stays where it is', () => {
    expect(run(moveOps(read, black, 'b3', black, 0)).values!['color:black']).toEqual(ids('b3', 'b1', 'b2'))
    expect(moveOps(read, black, 'b1', black, 0)).toEqual([])
    expect(run(moveOps(read, black, 'b2', yellow, 1)).values!['color:yellow']).toEqual(ids('y1', 'b2', 'y2'))
    expect(moveOps(testRead({ SHARED: { ...SHARED_SETS, values: { ...SHARED_SETS.values, 'color:yellow': ids('b1') } } }), black, 'b1', { ...yellow, tiles: black.tiles.slice(0, 1) }, 0)).toEqual([])
  })
  it('the first change of one size keeps the photos of its colour', () => {
    const m = skuRow(read, null, b, 'bk-m')!
    expect(run(insertOps(read, m, ['fit'], 1, black).ops).skus!['bk-m']).toEqual(ids('b1', 'fit', 'b2', 'b3'))
  })
})

describe('"Bring in live photos"', () => {
  const read = testRead({ SHARED: SHARED_SETS }), photo = (url: string) => url
  const row = (sku: string, photos: string[]): LiveRow => ({ row: `sku:${sku}`, label: sku, sku, productId: sku, value: sku.startsWith('bk') ? 'color:black' : 'color:yellow', error: null, slots: photos.map((url, i) => ({ slot: i ? `PT0${i}` : 'MAIN', url, match: 'DIFFERENT', words: '' })) })
  it('the place shows exactly what is on sale: the photos all colours end with become Common, a size that differs its own', () => {
    const live = [row('bk-m', ['b3', 'b1', 'care', 'spare']), row('bk-l', ['b3', 'b1', 'care', 'spare']), row('bk-xl', ['fit', 'care', 'spare']), row('yl-m', ['y2', 'care', 'spare']), row('yl-l', ['y2', 'care', 'spare']), row('yl-xl', ['y2', 'care', 'spare'])]
    const place = testPlace({ key: AMAZON, rows: [], live }), ops = liveOps(at(read, ALL)!, place, photo)
    const after = board(applyLocal(read, viewOf(ALL), ops), ALL)
    expect(after.common.tiles.map(t => t.shown)).toEqual(['care', 'spare'])
    expect(after.values.map(show)).toEqual(['MAIN=b3 1=b1 2=care* 3=spare*', 'MAIN=y2 1=care* 2=spare*'])
    expect(after.skus.find(s => s.productId === 'bk-xl')).toMatchObject({ own: true, photo: 'fit' })
  })
  it('eBay: the gallery is Common, each colour its row; a row that could not be read is left alone', () => {
    const ebay = (id: string, photos: string[], error: string | null = null): LiveRow => ({ row: id, label: id, value: null, error, slots: photos.map((url, i) => ({ slot: String(i + 1), url, match: 'SAME', words: '' })) })
    const place = testPlace({ key: EBAY, rows: [], live: [ebay('common', ['b1']), ebay('value:color:black', ['b2', 'b1']), ebay('value:color:yellow', [], 'no answer')] })
    expect(liveOps(at(read, { key: EBAY, market: null })!, place, photo)).toEqual([{ op: 'replace', set: 'common', assetIds: ['b1'] }, { op: 'replace', set: 'value:color:black', assetIds: ['b2', 'b1'] }])
    // A place that shows one gallery for all until now: the rows of the colours count again; and the other way round.
    expect(liveOps(at(read, { key: EBAY, market: null })!, place, photo, null)[0]).toEqual({ op: 'axis', axis: 'color' })
    const flat = testPlace({ key: EBAY, rows: [], live: [ebay('common', ['b1'])] })
    expect(liveOps(at(read, { key: EBAY, market: null })!, flat, photo, 'color')).toEqual([{ op: 'axis', axis: null }, { op: 'replace', set: 'common', assetIds: ['b1'] }])
  })
})
