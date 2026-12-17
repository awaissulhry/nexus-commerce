import { describe, expect, it } from 'vitest'
import { nearestSize, noteWithoutSizeAsked, noteWithSizeAsked, sizeAskedIn, sizeOnLineOnlyIn, sizeOnLineOnlyWords, sizeWordsStay, withCustomSizes } from './custom-size'

const SCALE = ['44', '46', '48', '50', '52', '54', '56', '58', '60']

describe('a size the product does not have, on a line of a person who may not change products', () => {
  it('is made in the nearest size the product has in this colour, the larger of two as near', () => {
    expect(nearestSize('58', ['48', '50', '56'], SCALE)).toBe('56')
    expect(nearestSize('44', ['48', '50', '56'], SCALE)).toBe('48')
    expect(nearestSize('54', ['52', '56'], SCALE)).toBe('56')
    expect(nearestSize('54', ['56', '52'], SCALE)).toBe('56')
    expect(nearestSize('58', [], SCALE)).toBeNull()
  })

  it('keeps the pieces and the price; the words are the size asked, of several sizes each with its pieces', () => {
    expect(withCustomSizes([{ size: '58', quantity: 1 }], [{ asked: '58', madeAs: '56' }], true)).toEqual({ sizes: [{ size: '56', quantity: 1 }], words: '58 × 1' }) // more sizes follow
    expect(withCustomSizes([{ size: '58', quantity: 1, unitPrice: '210' }], [{ asked: '58', madeAs: '56' }])).toEqual({ sizes: [{ size: '56', quantity: 1, unitPrice: '210' }], words: '58' })
    expect(withCustomSizes([{ size: '56', quantity: 2 }, { size: '58', quantity: 1 }], [{ asked: '58', madeAs: '56' }])).toEqual({ sizes: [{ size: '56', quantity: 3 }], words: '56 × 2, 58 × 1' })
    // Never one size at two prices: the custom one goes on a line of its own.
    expect(withCustomSizes([{ size: '56', quantity: 2, unitPrice: '200' }, { size: '58', quantity: 1, unitPrice: '210' }], [{ asked: '58', madeAs: '56' }])).toBeNull()
  })

  it('says it first, in both languages, and the Italian is found again from the API\'s English (several lines too)', () => {
    const one = sizeOnLineOnlyWords('SEED-JKT-01', [{ asked: '58', madeAs: '56' }])
    const two = sizeOnLineOnlyWords('SEED-GLV-02', [{ asked: '44', madeAs: '48' }, { asked: '60', madeAs: '56' }])
    expect(one.en).toBe('SEED-JKT-01 has no size 58 in this colour. Going on keeps it on this line only, as a custom size (58 is made as 56, and the line keeps the size asked). The product’s sizes do not change.')
    expect(one.it).toBe('SEED-JKT-01 non ha la taglia 58 in questo colore. Andando avanti resta solo su questa riga, come taglia speciale (58 si fa come 56, e la riga tiene la taglia chiesta). Le taglie del prodotto non cambiano.')
    for (const words of [one, two]) for (const locale of ['it', 'en'] as const) expect(sizeOnLineOnlyIn(words.en, locale)).toBe(words[locale])
    expect(sizeOnLineOnlyIn(`${one.en} ${two.en}`, 'it')).toBe(`${one.it} ${two.it}`)
    expect(sizeOnLineOnlyIn('Size 58 is not in the range of SEED-JKT-01: going on adds it to the range.', 'it')).toBeNull()
  })
})

describe('the size asked in the note for the floor', () => {
  it('is added once, keeps the customer\'s fuller words and goes with the size', () => {
    expect(noteWithSizeAsked(null, '58')).toBe('Size asked: 58')
    expect(noteWithSizeAsked('Red zip', '58')).toBe('Red zip · Size asked: 58')
    expect(noteWithSizeAsked('Red zip · Size asked: 58 long', '58')).toBe('Red zip · Size asked: 58 long')
    expect(sizeAskedIn('Red zip · Size asked: 58 long · Made to measure')).toBe('58 long')
    expect(sizeAskedIn('Red zip')).toBeNull()
    expect(noteWithoutSizeAsked('Red zip · Size asked: 58 long')).toBe('Red zip')
    expect(noteWithoutSizeAsked('Size asked: 58')).toBeNull()
    expect(noteWithSizeAsked('x'.repeat(2000), '58')).toHaveLength(2000)
  })

  it('stays true while the line keeps its sizes; its pieces too when the words say pieces', () => {
    const line = (size: string, quantity: number) => [{ size, quantity }]
    expect(sizeWordsStay('58', line('56', 2), line('56', 5))).toBe(true)
    expect(sizeWordsStay('58', line('56', 2), line('52', 2))).toBe(false)
    expect(sizeWordsStay('56 × 2, 58 × 1', line('56', 3), line('56', 4))).toBe(false)
  })

  it('stays true when the sizes that were still to come are filled in, as long as none said before gets fewer pieces', () => {
    const before = [{ size: '54', quantity: 1 }]
    expect(sizeWordsStay('54 long × 1', before, [{ size: '54', quantity: 2 }, { size: '50', quantity: 1 }], true)).toBe(true)
    expect(sizeWordsStay('54 long × 1', before, [{ size: '50', quantity: 3 }], true)).toBe(false)
    expect(sizeWordsStay('54 long × 1', before, [{ size: '54', quantity: 2 }, { size: '50', quantity: 1 }])).toBe(false)
  })
})
