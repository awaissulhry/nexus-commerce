import { describe, expect, it } from 'vitest'
import { libraryFacts } from './libraryModel'
import { addedWords, fileName, saleOfPhoto, versionWords } from './photoWords'
import { placeId, placeLayouts, placeLines, type LiveRow, type PlaceRow, type PlacesRead } from './places'
import { AMAZON, SHARED_SETS, SKUS, languages, testPlace, testRead } from './testRead'

const read = testRead({ SHARED: SHARED_SETS }), layouts = placeLayouts(read, languages), photo = (id: string) => read.library.find(a => a.id === id)!
describe('the words of a photo', () => {
  it('a name a person gave is shown, a storage code is not', () => {
    expect(fileName({ url: 'https://cdn.test/storm-armour-it.jpg?v=2' })).toBe('storm-armour-it.jpg')
    expect(fileName({ url: 'not an address' })).toBeNull()
  })
  it('the year stands there only when it is another one', () => {
    const now = new Date('2026-12-24T10:00:00Z')
    expect([addedWords('2026-12-12T10:00:00Z', now), addedWords('2025-03-02T10:00:00Z', now), addedWords(undefined, now)]).toEqual(['added 12 Dec', 'added 2 Mar 2025', null])
  })
  it('tells which other languages there are, and why Amazon shows this one', () => {
    const uses = libraryFacts(read, layouts).uses
    expect(versionWords(read, photo('chart-it'), uses.get('chart-it') ?? [])).toBe('Each place shows the version in its language. There is one in German too. Amazon keeps one photo set for all markets: a market shows another language only when you give it photos of its own.')
    expect(versionWords(read, photo('b1'), [])).toBeNull()
  })
  it('"On sale" only where the channel showed this photo', () => {
    const rows: PlaceRow[] = SKUS.map(s => ({ row: `sku:${s}`, label: s, sku: s, productId: s, value: s.startsWith('bk') ? 'color:black' : 'color:yellow', slots: [{ slot: 'MAIN', assetId: s.startsWith('bk') ? 'b1' : 'y1' }] }))
    const live = (same: boolean): LiveRow[] => rows.map(r => ({ ...r, error: null, slots: [{ slot: 'MAIN', url: 'u', match: same ? 'SAME' : 'DIFFERENT', words: same ? 'Same' : 'Old photo' }] }))
    const place = (same: boolean) => testPlace({ key: AMAZON, rows, live: live(same) }), at = layouts.get(placeId({ key: AMAZON, market: null }))!
    const { rows: _r, live: _l, dot: _d, ...summary } = place(true)
    const line = placeLines(read, { rootId: 'root', shared: { photo: null, words: '' }, canPublish: 0, places: [summary] } as unknown as PlacesRead, layouts).find(l => l.id === placeId({ key: AMAZON, market: null }))
    expect(saleOfPhoto(read, line, at, place(true), 'b1').words).toBe('On sale')
    expect(saleOfPhoto(read, line, at, place(false), 'b1').words).toBe('Not published')
    expect(saleOfPhoto(read, undefined, at, place(true), 'b1').words).toBe('Not known')
  })
})
