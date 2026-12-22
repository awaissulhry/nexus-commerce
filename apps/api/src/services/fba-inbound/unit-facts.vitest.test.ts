/**
 * Easy Send slice 8 — one unit's weight and size with their source. A wrong unit makes wrong boxes and a wrong Amazon
 * price: a number without a clear unit is "not known", never a guess.
 */
import { describe, expect, it } from 'vitest'
import { amazonUnitFacts, productUnitFacts } from './unit-facts.js'

const amazon = (attributes: unknown) => amazonUnitFacts(attributes, 'AMAZON_STORED')
const kg = (value: unknown, unit?: unknown) => amazon({ item_package_weight: [{ value, unit, marketplace_id: 'M1' }] }).weight?.kg ?? null
const side = (value: unknown, unit: unknown) => ({ value, unit })
const cm = (unit: string, l: number, w: number, h: number) => {
  const size = amazon({ item_package_dimensions: [{ length: side(l, unit), width: side(w, unit), height: side(h, unit) }] }).size
  return size && [size.lengthCm, size.widthCm, size.heightCm]
}

describe('amazonUnitFacts — what Amazon holds, in kg and cm', () => {
  it('reads every unit Amazon uses, rounded as the product stores it', () => {
    expect([kg(1.6, 'kilograms'), kg(600, 'grams'), kg(1, 'pounds'), kg(16, 'ounces'), kg('0.6', 'KG')]).toEqual([1.6, 0.6, 0.454, 0.454, 0.6])
    expect([cm('centimeters', 30, 25, 8), cm('millimeters', 300, 250, 80), cm('inches', 10, 10, 2)]).toEqual([[30, 25, 8], [30, 25, 8], [25.4, 25.4, 5.08]])
  })
  it('an unclear number is not known', () => {
    expect([kg(600), kg(600, ''), kg(600, 'hundredths_pounds'), kg('0,6', 'kilograms'), kg(0, 'grams'), kg(-1, 'kilograms'), kg(null, 'grams'), kg(0.0001, 'grams')]).toEqual(Array(8).fill(null))
    // No box to Amazon may weigh 600 kg: grams written as kilograms.
    expect(kg(600, 'kilograms')).toBeNull()
    const missingSide = { item_package_dimensions: [{ length: side(30, 'centimeters'), width: side(25, 'centimeters') }] }
    const oneBadUnit = { item_package_dimensions: [{ length: side(30, 'centimeters'), width: side(25, 'centimeters'), height: side(8, 'hands') }] }
    expect([amazon(missingSide).size, amazon(oneBadUnit).size]).toEqual([null, null])
    for (const nothing of [null, undefined, 'x', [], {}, { item_package_weight: null }, { item_package_weight: [] }, { item_package_weight: ['1 kg'] }]) expect(amazon(nothing)).toEqual({ weight: null, size: null })
  })
  it('two entries that say different things are not known; two that say the same are one', () => {
    const two = (a: unknown, b: unknown) => amazon({ item_package_weight: [a, b] }).weight?.kg ?? null
    expect(two({ value: 600, unit: 'grams' }, { value: 0.6, unit: 'kilograms' })).toBe(0.6)
    expect(two({ value: 600, unit: 'grams' }, { value: 0.9, unit: 'kilograms' })).toBeNull()
    expect(two({ value: 600, unit: 'grams' }, { value: 600 })).toBeNull()
  })
  it('the package comes first; the bare item only when Amazon has no package value, and its words say so', () => {
    const both = amazon({ item_weight: [{ value: 0.5, unit: 'kilograms' }], item_package_weight: [{ value: 0.7, unit: 'kilograms' }] })
    expect(both.weight).toEqual({ kg: 0.7, source: 'AMAZON_STORED', words: 'From Amazon: package' })
    expect(amazonUnitFacts({ item_weight: [{ value: 0.5, unit: 'kilograms' }] }, 'AMAZON_LISTING').weight).toEqual({ kg: 0.5, source: 'AMAZON_LISTING', words: 'From your Amazon listing: item without its package' })
    // An unreadable package weight is not replaced by a lighter one.
    expect(amazon({ item_weight: [{ value: 0.5, unit: 'kilograms' }], item_package_weight: [{ value: 0.7 }] }).weight).toBeNull()
    // The item's own size (a jacket laid flat) is not the size of what is packed.
    expect(amazon({ item_dimensions: [{ length: side(70, 'centimeters'), width: side(60, 'centimeters'), height: side(5, 'centimeters') }] }).size).toBeNull()
  })
})

describe('productUnitFacts — what the product holds', () => {
  const none = { weightValue: null, weightUnit: null, dimLength: null, dimWidth: null, dimHeight: null, dimUnit: null }
  it('a stored weight and size in any known unit', () => {
    expect(productUnitFacts({ weightValue: '600', weightUnit: 'g', dimLength: '300', dimWidth: '250', dimHeight: '80', dimUnit: 'mm' })).toEqual({
      weight: { kg: 0.6, source: 'PRODUCT', words: 'Stored on the product' }, weightUnclear: null,
      size: { lengthCm: 30, widthCm: 25, heightCm: 8, source: 'PRODUCT', words: 'Stored on the product' }, sizeUnclear: null,
    })
    expect(productUnitFacts(none)).toEqual({ weight: null, weightUnclear: null, size: null, sizeUnclear: null })
    expect(productUnitFacts({ ...none, weightValue: '0', weightUnit: 'kg' })).toMatchObject({ weight: null, weightUnclear: null })
  })
  it('a stored number Nexus cannot read is shown as stored', () => {
    expect(productUnitFacts({ ...none, weightValue: '0.6' })).toMatchObject({ weight: null, weightUnclear: '0.6 (no unit)' })
    expect(productUnitFacts({ ...none, weightValue: '2', weightUnit: 'stone' })).toMatchObject({ weight: null, weightUnclear: '2 stone' })
    expect(productUnitFacts({ ...none, dimLength: '30', dimHeight: '8', dimUnit: 'cm' })).toMatchObject({ size: null, sizeUnclear: '30 × – × 8 cm' })
    expect(productUnitFacts({ ...none, dimLength: '30', dimWidth: '25', dimHeight: '8' })).toMatchObject({ size: null, sizeUnclear: '30 × 25 × 8 (no unit)' })
  })
})
