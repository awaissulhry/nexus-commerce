import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { heard, typedSoFar } from './TypedNumberInput'

describe('a number typed in an older form', () => {
  it('🔴 a price: "25,90" is 25.9 (the browser made 2590 of it), "1.200" is asked and nothing goes out', () => {
    expect(typedSoFar('25,90', true)).toEqual({ value: '25.9', problem: null })
    expect(typedSoFar('1.200', true)).toEqual({ value: '', problem: '1.200 can be 1200 or 1,2. Type 1200 or 1,2.' })
    expect(typedSoFar('1.234,50', true).value).toBe('1234.5')
  })
  it('a weight is the decimal it looks like; a number still being typed is no fault', () => {
    expect(typedSoFar('1,2', false)).toEqual({ value: '1.2', problem: null })
    expect(typedSoFar('1.200', false)).toEqual({ value: '1.2', problem: null })
    expect(typedSoFar('139,', true)).toEqual({ value: '139', problem: null })
    expect(typedSoFar('', true)).toEqual({ value: '', problem: null })
    expect(typedSoFar('abc', true)).toMatchObject({ value: '', problem: expect.stringContaining('is not a number') })
  })
  it('🔴 while "1.200" is asked the form keeps the price from before; an empty field is an empty price', () => {
    expect(['1', '1.', '1.2', '1.20', '1.200', '1.2000'].map((text) => heard(text, '900', true)).slice(-2)).toEqual(['900', '1.2'])
    expect([heard('abc', '900', true), heard('1200', '900', true), heard('', '900', true), heard('1.200', '', true)]).toEqual(['900', '1200', '', ''])
  })
  it('🔴 every button of the wizard that saves a price or goes on asks first', () => {
    const source = (file: string) => readFileSync(new URL(`../[id]/list-wizard/${file}`, import.meta.url), 'utf8')
    const asks = (file: string) => source(file).match(/typedNumberAsks\(\)/g)?.length ?? 0
    expect([asks('ListWizardClient.tsx'), asks('steps/Step5Variations.tsx'), asks('steps/_MatrixVariantBuilder.tsx'), asks('steps/Step8Pricing.tsx')]).toEqual([2, 3, 1, 1])
  })
  it('the measure of a product sheet is no number field of the browser', () => {
    expect(readFileSync(new URL('../[id]/edit/_studio/sheet/AttributeShapeInput.tsx', import.meta.url), 'utf8')).not.toMatch(/type="number"/)
  })
})
