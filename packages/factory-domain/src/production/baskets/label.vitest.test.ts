import { describe, expect, it } from 'vitest'
import { basketMaterialOf, basketWordsOf } from './label'

describe("a basket's label and pieces (owb-fl-lm8, look G6)", () => {
  it('one garment: the product name, no count', () => {
    expect(basketWordsOf({ styleName: 'Race suit No. 19', part: null, quantity: 1, smallParts: false })).toEqual({ label: 'Race suit No. 19', pieces: null })
  })

  it('a small-parts basket says its pieces, even one', () => {
    expect(basketWordsOf({ styleName: 'Knee slider, molded', part: null, quantity: 20, smallParts: true })).toEqual({ label: 'Knee slider, molded', pieces: 20 })
    expect(basketWordsOf({ styleName: 'Knee slider, molded', part: null, quantity: 1, smallParts: true })).toEqual({ label: 'Knee slider, molded', pieces: 1 })
  })

  it('a basket with no good garment left says so: none, not "one garment"', () => {
    expect(basketWordsOf({ styleName: 'Race suit No. 19', part: null, quantity: 0, smallParts: false }).pieces).toBe(0)
  })

  it('a bundle of several garments says its pieces; the part it carries joins the name', () => {
    expect(basketWordsOf({ styleName: 'Seed jacket', part: 'SLEEVES', quantity: 50, smallParts: false })).toEqual({ label: 'Seed jacket · SLEEVES', pieces: 50 })
  })

  it('no name and no part: no label (blank words count as none)', () => {
    expect(basketWordsOf({ styleName: '  ', part: null, quantity: 1, smallParts: false })).toEqual({ label: null, pieces: null })
    expect(basketWordsOf({ styleName: null, part: ' SLEEVES ', quantity: 2, smallParts: false })).toEqual({ label: 'SLEEVES', pieces: 2 })
  })
})

describe("a basket's material (owb-fl-lm11, look rows 4, 26, 28)", () => {
  it('the name of its cell’s colourway, as the order page says a line’s Material; trimmed', () => {
    expect(basketMaterialOf('Black')).toBe('Black')
    expect(basketMaterialOf('  Kangaroo ')).toBe('Kangaroo')
  })

  it('a blank or missing name names nothing (the open "Not decided yet")', () => {
    expect(basketMaterialOf('')).toBeNull()
    expect(basketMaterialOf('   ')).toBeNull()
    expect(basketMaterialOf(null)).toBeNull()
    expect(basketMaterialOf(undefined)).toBeNull()
  })
})
