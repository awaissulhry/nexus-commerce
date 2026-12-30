import { describe, expect, it } from 'vitest'
import { ARTWORK_LIMITS, ARTWORK_PLACES, ARTWORK_WORDS, artworkChangeProblems, artworkGaps, artworkRowsOf, keptText, letterOf, placeOf, placesOf, rowsIn, type ArtworkFacts } from './artwork'

/**
 * owr-s4-7s step 2 (round 38 "Logos and artwork"): the logo rows, pure — the places per type (the design's TECH_PLACES, the jacket
 * list the fallback), the letters by the order of the rows in (a row taken out takes none), the gaps in the design's words, and
 * the limits said in words. Made-up rows.
 */

const row = (id: string, seq: number, extra: Partial<ArtworkFacts> = {}): ArtworkFacts => ({
  id,
  seq,
  createdAt: '2026-11-30T09:00:00.000Z',
  name: `Logo ${id}`,
  place: 'chestL',
  widthMm: 80,
  heightMm: 40,
  method: 'PRINT',
  colourReference: null,
  takenOutAt: null,
  ...extra,
})

describe('the places of a logo (TECH_PLACES)', () => {
  it('takes the suit, jacket and gloves lists; every other type the jacket list (S4 lead Q4)', () => {
    expect(placesOf('SUIT')).toBe(ARTWORK_PLACES.suit)
    expect(placesOf('GLOVES').map((place) => place.key)).toEqual(['handL', 'handR', 'cuffL', 'cuffR'])
    for (const type of ['JACKET', 'TROUSERS', 'VEST', 'OTHER']) expect(placesOf(type)).toBe(ARTWORK_PLACES.jacket)
    expect(ARTWORK_PLACES.jacket.map((place) => place.key)).toEqual(['chestL', 'chestR', 'chestC', 'sleeveL', 'sleeveR', 'backT', 'backC', 'collar'])
  })

  it('places each on its picture in percent, as the design computes it (x ÷ 1.2, y ÷ 1.6, one decimal)', () => {
    expect(placeOf('JACKET', 'chestL')).toEqual({ key: 'chestL', words: 'Left chest', view: 'FRONT', x: 61.7, y: 35 })
    expect(placeOf('JACKET', 'backT')).toMatchObject({ view: 'BACK', x: 50, y: 30 })
    expect(placeOf('SUIT', 'seat')).toMatchObject({ words: 'Seat', view: 'BACK' })
    expect(placeOf('JACKET', 'seat')).toBeNull()
    expect(placeOf('JACKET', null)).toBeNull()
  })
})

describe('the letters and the gaps', () => {
  it('letters the rows in by their order; a row taken out takes no letter', () => {
    const rows = [row('c', 2), row('a', 0), row('b', 1, { takenOutAt: '2026-11-30T10:00:00.000Z' })]
    expect(rowsIn(rows).map((entry) => entry.id)).toEqual(['a', 'c'])
    expect(artworkRowsOf(rows, 'JACKET').map((entry) => [entry.letter, entry.row.id])).toEqual([
      ['A', 'a'],
      ['B', 'c'],
    ])
    expect(letterOf(11)).toBe('L')
  })

  it('says a gap in the design\'s words, never refuses it', () => {
    expect(artworkGaps('B', { name: 'Number plate', widthMm: null, heightMm: null }, null)).toEqual(['Logo B (Number plate) has no place and no size'])
    expect(artworkGaps('A', { name: null, widthMm: 80, heightMm: null }, placeOf('JACKET', 'chestL'))).toEqual(['Logo A has no name and no size'])
    expect(artworkGaps('C', { name: 'Club', widthMm: 80, heightMm: 40 }, placeOf('JACKET', 'chestL'))).toEqual([])
    const lettered = artworkRowsOf([row('a', 0, { place: null, widthMm: null })], 'JACKET')[0]!
    expect(lettered).toMatchObject({ letter: 'A', place: null, gaps: ['Logo A (Logo a) has no place and no size'] })
  })
})

describe('the limits, in words', () => {
  it('12 rows, a name of 60, a colour reference of 40, a size of 1 to 2000 whole millimetres', () => {
    expect(ARTWORK_LIMITS).toMatchObject({ rows: 12, name: 60, colour: 40, mmMin: 1, mmMax: 2000 })
    expect(ARTWORK_WORDS.FULL).toBe('A product has 12 logo rows at most. Take one out first.')
    expect(ARTWORK_WORDS.ARCHIVED).toBe('This product is archived. Its logos stay as they are. Take the product back first.')
    expect(artworkChangeProblems('A', { widthMm: 5000 }, 'JACKET')).toEqual([{ path: 'body/widthMm', message: 'Logo A, the width: type a number from 1 to 2000, in millimetres. The old value stays.' }])
    expect(artworkChangeProblems('A', { heightMm: 0 }, 'JACKET')[0]!.message).toBe('Logo A, the height: type a number from 1 to 2000, in millimetres. The old value stays.')
    expect(artworkChangeProblems('A', { place: 'seat' }, 'JACKET')).toEqual([{ path: 'body/place', message: 'Logo A: choose one of the places of this product. The old value stays.', words: { en: 'Logo A: choose one of the places of this product. The old value stays.', it: 'Logo A: scegli uno dei posti di questo prodotto. Resta il valore di prima.' } }])
    expect(artworkChangeProblems('A', { name: 'x'.repeat(61) }, 'JACKET')[0]!.path).toBe('body/name')
    expect(artworkChangeProblems('A', { colourRef: 'y'.repeat(41) }, 'JACKET')[0]!.path).toBe('body/colourRef')
    expect(artworkChangeProblems('A', { name: '  Club  ', place: 'collar', widthMm: 2000, heightMm: 1, colourRef: null }, 'JACKET')).toEqual([])
  })

  it('keeps a typed text trimmed; empty is none (the database takes no space at either end)', () => {
    expect(keptText('  Pantone 186 C ')).toBe('Pantone 186 C')
    expect(keptText('   ')).toBeNull()
    expect(keptText(null)).toBeNull()
  })
})
