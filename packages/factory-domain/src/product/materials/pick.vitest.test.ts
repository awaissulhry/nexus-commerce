import { describe, expect, it } from 'vitest'
import { calledIn, isOfAnotherBrand, type BrandName, type MaterialTies } from './pick'

// Made-up brands and materials.
const A: BrandName = { id: 'brand-a', names: ['Seed Falcon Racing S.r.l.', 'Falcon Racing', 'FALC'] }
const B: BrandName = { id: 'brand-b', names: ['Heron Moto GmbH', 'HERON'] }
const ties = (over: Partial<MaterialTies> = {}): MaterialTies => ({ kind: 'LEATHER', name: 'Cowhide 1.2 mm', code: 'COW-12', sentBy: [], ours: true, usedFor: [], ...over })
const others = (material: MaterialTies, brand: string | null = 'brand-a') => isOfAnotherBrand(material, brand, [A, B])

describe('whose material it is', () => {
  it('the factory’s own is everybody’s, also when it was used for one brand only so far', () => {
    expect(others(ties())).toBe(false)
    expect(others(ties({ usedFor: ['brand-b'] }))).toBe(false)
    expect(others(ties({ sentBy: ['brand-b'], ours: true }))).toBe(false)
  })
  it('what a brand sends itself is only for its own products', () => {
    const sent = ties({ sentBy: ['brand-b'], ours: false })
    expect([others(sent), others(sent, 'brand-b'), others(sent, null)]).toEqual([true, false, true])
  })
  it('a label or a packaging of other brands only', () => {
    for (const kind of ['LABEL', 'PACKAGING'] as const) {
      expect(others(ties({ kind, usedFor: ['brand-b', 'brand-b'] }))).toBe(true)
      expect(others(ties({ kind, usedFor: ['brand-b', null] }))).toBe(false)
      expect(others(ties({ kind, usedFor: ['brand-b', 'brand-a'] }))).toBe(false)
      expect(others(ties({ kind }))).toBe(false)
    }
  })
  it('a name that says another customer’s name', () => {
    expect(others(ties({ name: 'Zip pull Heron Moto, silver' }))).toBe(true)
    expect(others(ties({ code: 'ZIP-HERON-1' }))).toBe(true)
    expect(others(ties({ name: 'Zip pull Falcon Racing' }))).toBe(false)
    expect(others(ties({ name: 'Zip pull Falcon Racing' }), null)).toBe(true)
    // Not inside another word.
    expect(others(ties({ name: 'Heronsgate thread' }))).toBe(false)
  })
  it('a company is called by its name without its form', () => {
    expect(calledIn('patch falcon-racing big', { id: 'x', names: ['Falcon Racing S.r.l.'] })).toBe(true)
    expect(calledIn('Srl', { id: 'x', names: ['S.r.l.'] })).toBe(false)
  })
})
