import { expect, it } from 'vitest'
import { counted, unitShort, wordFor } from './words'

it('the unit fits the number before it, whichever form the page has', () => {
  expect(['1', '0', '2', '1,5', '1.0000', '11', '-1'].map((quantity) => counted(quantity, 'paio'))).toEqual(['1 paio', '0 paia', '2 paia', '1,5 paia', '1.0000 paio', '11 paia', '-1 paio'])
  expect([counted(1, 'paia'), counted(1, 'pelli'), counted(3, 'rotolo'), counted(1, 'rolls'), counted(0, 'pair')]).toEqual(['1 paio', '1 pelle', '3 rotoli', '1 roll', '0 pairs'])
})
it('a thousand is not one', () => {
  expect([counted('1.000', 'paio'), counted('1,000', 'pair'), counted('1.001', 'paio')]).toEqual(['1.000 paia', '1,000 pairs', '1.001 paia'])
})
it('a unit with one form, or a word that nobody knows, stays', () => {
  expect(['pz', 'm²', 'ft²', 'kg', 'barattoli', ''].map((word) => wordFor(1, word))).toEqual(['pz', 'm²', 'ft²', 'kg', 'barattoli', ''])
  expect(unitShort('PAIR', 'it', '1')).toBe('paio')
})
