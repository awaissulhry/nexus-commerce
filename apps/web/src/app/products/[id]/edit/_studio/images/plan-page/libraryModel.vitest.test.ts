import { describe, expect, it } from 'vitest'

import { findPhotos, libraryChips, libraryFacts, pixelWords, placesOf, sizeWords, useLines, useWords, versionStrip } from './libraryModel'
import { placeLayouts } from './places'
import { nameInRow, shortLabels } from './shortNames'
import { AMAZON_DE, OUTLET, SHARED_SETS, ids, languages, testPhoto, testRead } from './testRead'

const read = testRead({ SHARED: { ...SHARED_SETS, skus: { 'bk-xl': ids('b1', 'fit') } }, [OUTLET]: { values: { 'color:yellow': ids('spare') } } },
  [testPhoto('small', { width: 640, height: 480, label: 'Giallo cuff' }), testPhoto('film', { mediaType: 'VIDEO' }), testPhoto('unsized', { width: null, height: null, lookalikes: [{ id: 'b1', distance: 1 }] })])
const facts = libraryFacts(read, placeLayouts(read, languages))
const find = (text: string, extra = {}) => findPhotos(read, facts, { chip: 'all', text, ...extra }).map(a => a.id)

describe('the library', () => {
  it('counts the places that show a photo: each market, each listing, each shop — "All markets" is not one more', () => {
    expect(placesOf(facts.uses.get('b2')!).length).toBe(5) // Amazon IT, DE · eBay IT, Outlet · the shop
    expect(useLines(facts.uses.get('b1')!).map(l => l.words)[0]).toBe('Nero MAIN · BK-XL MAIN'.split(' · ')[0])
    expect(useLines(facts.uses.get('fit')!)[0].words).toBe('BK-XL 1')
    expect(useWords(facts, 'film')).toEqual({ text: 'Not used', none: true })
    // A language nobody shows now is in a set all the same: not "Not used", or somebody deletes it.
    expect(useWords(facts, 'chart-de')).toEqual({ text: 'Not shown now', none: true })
    const de = testRead({ SHARED: SHARED_SETS, [AMAZON_DE]: { common: ids('chart-it') } })
    expect(useWords(libraryFacts(de, placeLayouts(de, languages)), 'chart-de').text).toBe('1 place')
  })
  it('finds by name, colour in both languages, and language', () => {
    expect(find('yellow')).toEqual(['y1', 'y2', 'spare', 'small'])
    expect(find('nero')).toEqual(['b1', 'b2', 'b3', 'fit'])
    expect(find('german chart')).toEqual(['chart-de'])
    expect(find('', { value: 'none', chip: 'words' })).toEqual(['chart-it', 'chart-de'])
    expect(find('', { language: 'it' })).toEqual(['chart-it'])
  })
  it('the filters count what they show, and an empty one is not drawn', () => {
    const chips = Object.fromEntries(libraryChips(read, facts, 'all').map(c => [c.id, c.count]))
    expect(chips).toMatchObject({ all: read.library.length, small: 1, nosize: 1, alike: 1, words: 2, video: 1 })
    expect(findPhotos(read, facts, { chip: 'unused', text: '' }).map(a => a.id)).toEqual(['small', 'film', 'unsized'])
    const plain = testRead({ SHARED: SHARED_SETS })
    expect(libraryChips(plain, libraryFacts(plain, placeLayouts(plain, languages)), 'all').some(c => c.id === 'video')).toBe(false)
  })
  it('shows a version for each language, and the ones that miss', () => {
    expect(versionStrip(read, read.library.find(a => a.id === 'chart-it')!).map(v => `${v.language}:${v.photo?.id ?? '-'}`)).toEqual(['it:chart-it', 'en:-', 'de:chart-de'])
    expect(versionStrip(read, read.library.find(a => a.id === 'b1')!)).toEqual([])
  })
  it('writes sizes a person reads', () => {
    expect([sizeWords(812_345), sizeWords(12_373_196), sizeWords(null), pixelWords({ width: 2000, height: 1500 }), pixelWords({ width: null, height: 5 })]).toEqual(['0.8 MB', '12.4 MB', '', '2,000 × 1,500 px', 'size not known'])
  })
  it('leaves out the words every photo begins with', () => {
    const list = ['Storm Touring Jacket Black front', 'storm touring jacket Yellow 2', 'Storm Touring Jacket', 'Size chart'].map((label, i) => ({ id: String(i), label }))
    expect([...shortLabels(list, 'Storm Touring Jacket')]).toEqual([['0', 'Black front'], ['1', 'Yellow 2']])
    expect([...shortLabels([1, 2, 3].map(n => ({ id: String(n), label: `Old shoot March 2026 ${n}` })), null).values()]).toEqual(['Photo 1', 'Photo 2', 'Photo 3'])
  })
  it('does not say the colour again in the row of that colour', () => {
    expect(['Black front 1', 'black 2', 'Black', 'Blackout 3', 'Size chart'].map(label => nameInRow(label, 'Black'))).toEqual(['Front 1', 'Photo 2', 'Black', 'Blackout 3', 'Size chart'])
    expect([nameInRow('Dark blue back', 'Dark blue'), nameInRow('Front', null)]).toEqual(['Back', 'Front'])
  })
})
