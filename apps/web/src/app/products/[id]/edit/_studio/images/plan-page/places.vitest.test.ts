import { describe, expect, it } from 'vitest'

import { applyLocal } from './model'
import { firstPhoto, placeId, placeLayouts, placeLines, placeOfAddress, readTime, saleRows, slotState, viewOf, type LiveRow, type PlaceRow, type PlacesRead } from './places'
import { AMAZON, AMAZON_DE, EBAY, OUTLET, SHARED_SETS, SKUS, ids, languages, testPlace, testRead } from './testRead'

const read = testRead({ SHARED: SHARED_SETS })

describe('the list of places', () => {
  it('stands before the server answers: names, marks and photos from the family read, no invented state', () => {
    const lines = placeLines(read, null, placeLayouts(read, languages))
    expect(lines.map(l => `${l.group}|${l.mark ?? ''}|${l.label}|${l.title}|${l.photo}|${l.state?.words ?? '?'}`)).toEqual([
      '||Shared photos|Shared photos|chart-it|For every place', 'Amazon||All markets|Amazon · all markets|b1|?', 'Amazon||IT|Amazon · IT|b1|?', 'Amazon||DE|Amazon · DE|b1|?',
      'eBay|0|IT|eBay · IT|chart-it|?', 'eBay|1|IT · Outlet|eBay · IT · Outlet|chart-it|?', 'Shopify||Online shop|Shopify · Online shop|chart-it|?'])
  })
  it('takes the state words from the server as they are', () => {
    const said: PlacesRead = { rootId: 'root', shared: { photo: null, words: '' }, canPublish: 3, places: [{ key: AMAZON, market: 'DE', channel: 'AMAZON', name: 'Amazon · DE', account: null, mark: null, photo: null, photos: { tone: 'changed', words: '8 wait for the ZIP', changed: 8 }, ownPhotos: true, canSend: false, why: 'x', readAt: null }] }
    expect(placeLines(read, said, placeLayouts(read, languages)).find(l => l.label === 'DE')?.state).toEqual({ tone: 'changed', words: '8 wait for the ZIP' })
  })
  it('two accounts of one channel stand apart, with the account in the title', () => {
    const two = { ...read, destinations: [...read.destinations, { ...read.destinations[1], key: 'LISTING:EBAY:IT:two:', accountId: 'two', accountLabel: 'Second shop', listingMark: null }] }
    const lines = placeLines(two, null, placeLayouts(two, languages)).filter(l => l.channel === 'EBAY')
    expect([...new Set(lines.map(l => l.group))]).toEqual(['eBay · Test shop', 'eBay · Second shop'])
    expect(lines.at(-1)?.title).toBe('eBay · IT · Second shop')
  })
  it('a market with photos of its own is computed by itself, the others show what the account sends', () => {
    const own = testRead({ SHARED: SHARED_SETS, [AMAZON_DE]: { values: { 'color:black': ids('b2') } } }), layouts = placeLayouts(own, languages)
    expect(firstPhoto(layouts.get(placeId({ key: AMAZON, market: 'DE' }))?.layout)).toBe('b2')
    expect(layouts.get(placeId({ key: AMAZON, market: 'IT' }))!.layout).toBe(layouts.get(placeId({ key: AMAZON, market: null }))!.layout)
  })
  it('finds the place of an upload that waits again', () => {
    expect(placeOfAddress({ layer: 'LISTING', channel: 'AMAZON', marketplace: 'DE', accountId: 'amz', aliasKey: '', marketOnly: true })).toEqual({ key: AMAZON, market: 'DE' })
    expect(placeOfAddress({ layer: 'LISTING', channel: 'EBAY', marketplace: 'IT', accountId: 'acc', aliasKey: 'outlet' })).toEqual({ key: OUTLET, market: null })
    expect(placeOfAddress({ layer: 'SHARED' })).toEqual({ key: null, market: null })
  })
})

describe('on sale now', () => {
  const rows: PlaceRow[] = SKUS.map(s => ({ row: `sku:${s}`, label: s, sku: s.toUpperCase(), productId: s, value: s.startsWith('bk') ? 'color:black' : 'color:yellow', slots: [{ slot: 'MAIN', assetId: s.startsWith('bk') ? 'b1' : 'y1' }] }))
  const live = (row: PlaceRow, match: 'SAME' | 'DIFFERENT' | 'NOT_KNOWN', error: string | null = null): LiveRow => ({ ...row, error, slots: [{ slot: 'MAIN', url: 'u', match, words: match === 'SAME' ? 'Same' : match === 'DIFFERENT' ? 'Italian text' : 'Not known' }, { slot: 'SWCH', url: null, match: null, words: null }] })
  const layout = placeLayouts(read, languages).get(placeId({ key: AMAZON, market: 'IT' }))!
  it('sizes of a colour that show the same are one line; the one that differs stands apart', () => {
    const place = testPlace({ key: AMAZON, market: 'IT', rows, live: rows.map(r => live(r, r.row === 'sku:bk-xl' ? 'DIFFERENT' : r.row === 'sku:yl-l' ? 'NOT_KNOWN' : 'SAME', r.row === 'sku:yl-l' ? 'SKU not found' : null)) })
    expect(saleRows(read, place, layout).map(r => `${r.label}|${r.different}|${r.unknown}|${r.error ?? ''}|${r.slots.map(s => `${s.name} ${s.state?.words}`).join()}`)).toEqual([
      'Nero|0|0||MAIN Same', 'Nero · XL|1|0||MAIN Italian text', 'Giallo|0|0||MAIN Same', 'Giallo · L|0|1|SKU not found|MAIN Not known'])
  })
  it('never says "Same" about a photo the server did not compare', () => {
    const same = { slot: 'MAIN', url: 'u', match: 'SAME' as const, words: 'Same' }
    expect(slotState(same, 'b1', 'b1')?.match).toBe('SAME')
    expect(slotState(same, 'b1', 'b2')).toMatchObject({ match: 'DIFFERENT', words: 'Old photo' })
    expect(slotState({ ...same, match: 'NOT_KNOWN' }, 'b1', 'b2')?.words).toBe('Not known')
    expect(slotState({ ...same, url: null, match: 'DIFFERENT' }, 'b1', 'b2')?.words).toBe('Not on sale yet')
    const moved = applyLocal(read, viewOf({ key: AMAZON, market: null }), [{ op: 'remove', set: 'value:color:black', assetId: 'b1' }])
    const after = placeLayouts(moved, languages).get(placeId({ key: AMAZON, market: 'IT' }))!
    expect(saleRows(moved, testPlace({ key: AMAZON, rows, live: rows.map(r => live(r, 'SAME')) }), after)[0]).toMatchObject({ label: 'Nero', different: 1 })
  })
  it('says when it was read', () => {
    const now = new Date('2026-12-24T12:00:00')
    expect(readTime('2026-12-24T08:52:00', now)).toBe('08:52')
    expect(readTime('2026-12-20T08:52:00', now)).toBe('20 Dec 08:52')
    expect(readTime(null, now)).toBe('')
  })
  it('eBay keeps its rows', () => {
    const at = placeLayouts(read, languages).get(placeId({ key: EBAY, market: null }))!
    const place = testPlace({ key: EBAY, rows: [{ row: 'common', label: 'Common', value: null, slots: [{ slot: '1', assetId: 'chart-it' }] }], live: [{ row: 'common', label: 'Common', value: null, error: null, slots: [{ slot: '1', url: 'u', match: 'SAME', words: 'Same' }] }] })
    expect(saleRows(read, place, at)).toMatchObject([{ label: 'Common', different: 0, slots: [{ name: 'MAIN', index: 0 }] }])
  })
})
