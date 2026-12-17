import { describe, expect, it } from 'vitest'
import { designColours, ownDesignIn, ownDesignWords } from './own-design'

// s2-lines-tabs (the lead's decision of 2026-12-17): what a Confirm adds to the customer's own draft design, in words. Made-up names.
describe('what a Confirm adds to a design', () => {
  const both = { code: 'VIO-482913', colours: ['Nero'], sizes: ['54'] }

  it('says it first, in both languages, and that the design stays a draft', () => {
    const words = ownDesignWords([both])
    expect(words.en).toBe('Going on adds to VIO-482913, this customer’s own draft design: colour “Nero” and size 54. It stays a draft.')
    expect(words.it).toBe('Andando avanti si aggiunge a VIO-482913, un design di questo cliente ancora in bozza: colore “Nero” e taglia 54. Resta una bozza.')
    expect(ownDesignWords([{ ...both, sizes: [] }]).en).toContain('design: colour “Nero”. It stays')
    expect(ownDesignWords([{ ...both, colours: [] }]).it).toContain('bozza: taglia 54. Resta')
  })

  it('reads the API’s English back in the reader’s language: several designs, colours with signs in their names', () => {
    const designs = [both, { code: 'VIO-000001', colours: ['Red and white, matt', 'Blue “night”'], sizes: ['50', '3XL'] }, { code: 'VIO-000002', colours: [], sizes: ['One size'] }, { code: 'VIO-000003', colours: ['As asked'], sizes: [] }]
    const words = ownDesignWords(designs)
    expect(ownDesignIn(words.en, 'it')).toBe(words.it)
    expect(ownDesignIn(words.en, 'en')).toBe(words.en)
    expect(ownDesignIn('SEED-JKT-01 is archived: going on restores it.', 'it')).toBeNull()
  })

  it('one colour for the same words, the colour as asked for a row that says none', () => {
    expect(designColours(['Petrol  blue', 'petrol blue ', null, '', 'Red'], 'en', 120)).toEqual(['Petrol  blue', 'Petrol  blue', 'As asked', 'As asked', 'Red'])
    expect(designColours([null], 'it', 120)).toEqual(['Come richiesto'])
    expect(designColours(['x'.repeat(200)], 'en', 120)[0]).toHaveLength(120)
  })
})
