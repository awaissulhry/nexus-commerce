import { describe, expect, it } from 'vitest'
import { tickPasses } from '../../core/overrides'
import { JUST_ORDERED, justOrderedCheck, type JustOrdered } from './just-ordered'

const found = (over: Partial<JustOrdered> = {}): JustOrdered => ({ thing: 'Zip black, 60 cm', quantity: '40.0000', uom: 'PCS', by: 'Seed Berta', number: 'SEED-PO-0012', minutes: 3, ...over })

describe('two buyers of the same thing', () => {
  it('nobody ordered it just now: nothing is asked', () => {
    expect(justOrderedCheck([])).toBeNull()
  })

  it('says who, how many, when and on which order, in both languages; a tick passes it', () => {
    const check = justOrderedCheck([found()])!
    expect(check).toMatchObject({ code: JUST_ORDERED, overridable: true })
    expect(check.said!.en).toMatch(/^Seed Berta ordered 40 .+ of Zip black, 60 cm 3 minutes ago \(SEED-PO-0012\)\. If you order it too, it comes twice\.$/)
    expect(check.said!.it).toMatch(/^Seed Berta ha ordinato 40 .+ di Zip black, 60 cm 3 minuti fa \(SEED-PO-0012\)\. Se la ordini anche tu, arriva due volte\.$/)
    expect(tickPasses(JUST_ORDERED)).toBe(true)
  })

  it('an order the reader may not open has no number, a person who is gone no name; several things are one question', () => {
    const { en, it } = justOrderedCheck([found({ by: null, number: null, minutes: 0 }), found({ thing: 'Glue', quantity: '1.5000', minutes: 1 })])!.said!
    expect(en).toContain('A colleague ordered 40')
    expect(en).toContain('just now.')
    expect(en).toContain('1.5 ')
    expect(it).toContain('1,5 ')
    expect(it).toContain('1 minuto fa')
    expect(en.match(/comes twice/g)).toHaveLength(1)
  })
})
