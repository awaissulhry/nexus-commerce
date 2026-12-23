import { describe, expect, it } from 'vitest'
import { NEW_DESIGN_KINDS } from '../../product/portal-designs/rules'
import { STYLE_CODE } from '../../product/styles/rules'
import { COLOURWAY_CODE } from '../../product/styles/colourways'
import { brandLetters, closeProducts, colourCode, colourOfWords, kindOfGarment, newProductFacts, newProductKey, OTHER_PRODUCT_KINDS, productCode, productWordsKey, sizeOnLine, sizesOnLine, wordsAlike, hasNoLeather } from './rules'

describe('an Other row at Confirm: the new product', () => {
  it('keeps a protective kind PPE category II (the certificate stop at print stays); goods are not PPE', () => {
    for (const kind of ['suit', 'jacket', 'gloves'] as const) expect(newProductFacts(kind).ppeCategory, kind).toBe('CATEGORY_II')
    for (const kind of ['hoodie', 'tee', 'molded', 'goods'] as const) expect(newProductFacts(kind).ppeCategory, kind).toBe('NOT_PPE')
    expect(OTHER_PRODUCT_KINDS).toEqual([...NEW_DESIGN_KINDS, 'goods'])
    expect(newProductFacts('suit').mtmAllowed).toBe(true)
  })

  it('offers the kind a row’s garment type names; anything else is the office’s pick', () => {
    expect(kindOfGarment('Race Suit')).toBe('suit')
    expect(kindOfGarment('gloves')).toBe('gloves')
    expect(kindOfGarment('Cardboard tag')).toBeNull()
    expect(kindOfGarment(null)).toBeNull()
  })

  it('makes ONE product of equal words of one kind, and another of another kind', () => {
    expect(newProductKey({ name: 'Cardboard tags, 5 × 9 cm', kind: 'goods' })).toBe(newProductKey({ name: 'cardboard TAGS 5 9 CM', kind: 'goods' }))
    expect(newProductKey({ name: 'Tag', kind: 'goods' })).not.toBe(newProductKey({ name: 'Tag', kind: 'tee' }))
    expect(productWordsKey('Tuta “Città” nº 27')).toBe('tuta citta n 27')
  })

  it('offers a close product of the customer, the same words first; something else never', () => {
    const own = [
      { styleId: 'a', code: 'VIO-1', name: 'Race suit no 27' },
      { styleId: 'b', code: 'VIO-2', name: 'Cardboard tags' },
      { styleId: 'c', code: 'VIO-3', name: 'Race suit No. 27' },
    ]
    const found = closeProducts('race suit No 27', own)
    expect(found.map((entry) => [entry.styleId, entry.same])).toEqual([['a', true], ['c', true]])
    expect(closeProducts('Cardbord tag', own).map((entry) => [entry.styleId, entry.same])).toEqual([['b', false]])
    expect(closeProducts('Gloves', own)).toEqual([])
    expect(closeProducts('', own)).toEqual([])
    expect(wordsAlike('suit race', 'race suit')).toBeGreaterThan(0.9)
  })

  it('gives a code of the brand’s letters and random digits, never one that counts', () => {
    expect(brandLetters('Viorev Racing')).toBe('VIO')
    expect(brandLetters('Élan')).toBe('ELA')
    expect(brandLetters('7')).toBe('NEW')
    expect(productCode('Viorev Racing', 42)).toBe('VIO-000042')
    for (const draw of [0, 7, 999_999, 1_234_567]) expect(productCode('Viorev Racing', draw)).toMatch(STYLE_CODE)
    expect(productCode('Viorev Racing', 482_913)).not.toMatch(/-\d$/)
    expect(colourCode('Rosso Viorev', 482)).toBe('ROSSO482')
    for (const words of ['Rosso Viorev', 'n°7', '×', 'a']) expect(colourCode(words, 5), words).toMatch(COLOURWAY_CODE)
  })

  it('finds a colour the product has by its words, whatever the case', () => {
    const colours = [{ code: 'RED', name: 'Racing red' }, { code: 'BLK', name: 'Black' }]
    expect(colourOfWords('racing RED', colours)?.code).toBe('RED')
    expect(colourOfWords('blk', colours)?.code).toBe('BLK')
    expect(colourOfWords('blue', colours)).toBeNull()
    expect(colourOfWords('  ', colours)).toBeNull()
  })
})

describe('a size in words', () => {
  const facts = { range: ['48', '50', '52'], scale: ['46', '48', '50', '52', '54'], baseSize: '50' }

  it('is the product’s own size when it has it, of the range or of the scale', () => {
    expect(sizeOnLine('52', facts)).toEqual({ size: '52', words: null })
    expect(sizeOnLine(' 54 ', facts)).toEqual({ size: '54', words: null })
  })

  it('is the size its words hold, the words kept', () => {
    expect(sizeOnLine('54 long', facts)).toEqual({ size: '54', words: '54 long' })
    expect(sizeOnLine('tall xl', { range: ['M', 'XL'], scale: ['M', 'XL'], baseSize: null })).toEqual({ size: 'XL', words: 'tall xl' })
  })

  it('is one size of the product when nothing matches, the words kept; nothing said: no words', () => {
    expect(sizeOnLine('custom', facts)).toEqual({ size: '50', words: 'custom', guessed: 'BASE' })
    expect(sizeOnLine('custom', { ...facts, baseSize: null })).toEqual({ size: '48', words: 'custom', guessed: 'FIRST' })
    expect(sizeOnLine(null, facts)).toEqual({ size: '50', words: null })
    expect(sizeOnLine('M', { range: [], scale: [], baseSize: null })).toBeNull()
  })

  it('puts a line’s sizes onto the scale: two that become one size are added, the words say each with its pieces', () => {
    const facts = { range: ['50', '52', '54'], scale: ['50', '52', '54', '56'], baseSize: '52' }
    expect(sizesOnLine([{ size: '54 long', quantity: 2 }], facts)).toEqual({ sizes: [{ size: '54', quantity: 2 }], words: '54 long', said: [{ words: '54 long', size: '54' }] })
    expect(sizesOnLine([{ size: '54 long', quantity: 2 }, { size: '54', quantity: 1 }, { size: '50', quantity: 1 }], facts)).toEqual({ sizes: [{ size: '54', quantity: 3 }, { size: '50', quantity: 1 }], words: '54 long × 2, 54 × 1, 50 × 1', said: [{ words: '54 long', size: '54' }] })
    expect(sizesOnLine([{ size: '52', quantity: 4 }], facts)).toEqual({ sizes: [{ size: '52', quantity: 4 }], words: null, said: [] })
    expect(sizesOnLine([], facts)).toEqual({ sizes: [], words: null, said: [] })
  })
})

describe('a piece that has no leather', () => {
  it('is known by its words in both languages, or by the kind picked; anything else may have some', () => {
    for (const words of ['Team T-shirt, black', 'tshirts for the paddock', 'Hoodie with the big logo', 'Maglietta nera', 'felpe della squadra', 'Hang tags', 'Etichette', 'Polo shirt']) expect(hasNoLeather(words), words).toBe(true)
    for (const words of ['Race suit, one piece', 'Jacket like the last one', 'Gloves', 'Leather cap', 'Cappellino in pelle', 'Steel captain jacket', '', null]) expect(hasNoLeather(words), String(words)).toBe(false)
    expect([hasNoLeather('Black, with our logo', 'T-shirt'), hasNoLeather('Black, with our logo', 'tee'), hasNoLeather('Black, with our logo', 'Jacket')]).toEqual([true, true, false])
  })
})
