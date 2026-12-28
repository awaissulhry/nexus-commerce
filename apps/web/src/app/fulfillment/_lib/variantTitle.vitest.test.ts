import { describe, expect, it } from 'vitest'
import { variantTitle } from './variantTitle'

describe('variantTitle', () => {
  it('never says the colour and the size twice, however the name joins them', () => {
    expect(variantTitle('Stivali moto Adventure GT Nero 39', 'Nero · 39')).toBe('Stivali moto Adventure GT Nero 39')
    expect(variantTitle('Jacket BLACK/L', 'Black · L')).toBe('Jacket BLACK/L')
  })
  it('adds what the name does not say; a part of a word is not the word', () => {
    expect(variantTitle('GALE Touring Jacket', 'Black · L')).toBe('GALE Touring Jacket · Black · L')
    expect(variantTitle('Jacket XL', 'L')).toBe('Jacket XL · L')
    expect(variantTitle('Jacket', null)).toBe('Jacket')
  })
})
