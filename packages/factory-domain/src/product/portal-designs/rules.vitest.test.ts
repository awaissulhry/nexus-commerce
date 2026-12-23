import { describe, expect, it } from 'vitest'
import { designFactsOfType, NEW_DESIGN_FACTS, saidProtection } from './rules'

describe('s2-grid: a new design of one of the factory’s own product types', () => {
  it('a protective type starts as PPE category II unless the type names its own', () => {
    expect(designFactsOfType({ productType: 'JACKET', defaultPpeCategory: null })).toEqual({ productType: 'JACKET', ppeCategory: 'CATEGORY_II', mtmAllowed: false })
    expect(designFactsOfType({ productType: 'GLOVES', defaultPpeCategory: 'CATEGORY_III' })).toEqual({ productType: 'GLOVES', ppeCategory: 'CATEGORY_III', mtmAllowed: false })
  })
  it('tags, labels and other goods are not PPE; a suit is made to measure', () => {
    expect(designFactsOfType({ productType: 'OTHER', defaultPpeCategory: null }).ppeCategory).toBe('NOT_PPE')
    expect(designFactsOfType({ productType: 'SUIT', defaultPpeCategory: null })).toEqual({ productType: 'SUIT', ppeCategory: 'CATEGORY_II', mtmAllowed: true })
  })
  it('agrees with the window’s six fixed kinds', () => {
    for (const facts of Object.values(NEW_DESIGN_FACTS)) {
      const { typeName: _name, ...rest } = facts
      expect(designFactsOfType({ productType: facts.productType, defaultPpeCategory: null })).toEqual(rest)
    }
  })

  it('a guess by the kind is not said: only the factory\u2019s own type, or a thing that protects nobody, says it', () => {
    expect(saidProtection(NEW_DESIGN_FACTS.jacket, null)).toBeUndefined()
    expect(saidProtection(NEW_DESIGN_FACTS.jacket, { defaultPpeCategory: null })).toBeUndefined()
    expect(saidProtection(NEW_DESIGN_FACTS.jacket, { defaultPpeCategory: 'CATEGORY_II' })).toBe('CATEGORY_II')
    expect(saidProtection(NEW_DESIGN_FACTS.tee, null)).toBe('NOT_PPE')
    expect(saidProtection(null, { defaultPpeCategory: null })).toBeUndefined()
    expect(saidProtection(null, { defaultPpeCategory: 'NOT_PPE' })).toBe('NOT_PPE')
  })
})
