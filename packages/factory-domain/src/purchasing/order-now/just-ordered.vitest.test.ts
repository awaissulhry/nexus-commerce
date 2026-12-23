import { describe, expect, it } from 'vitest'
import { tickPasses } from '../../core/overrides'
import { JUST_ORDERED, justOrderedCheck, type JustOrdered } from './just-ordered'

const found = (over: Partial<JustOrdered> = {}): JustOrdered => ({ key: 'zip', orderId: 'po-12', thing: 'Zip black, 60 cm', quantity: '40.0000', uom: 'PCS', by: 'Seed Berta', number: 'SEED-PO-0012', draft: false, minutes: 3, ...over })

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
    const { en, it } = justOrderedCheck([found({ by: null, number: null, minutes: 0 }), found({ key: 'glue', thing: 'Glue', quantity: '1.5000', minutes: 1 })])!.said!
    expect(en).toContain('A colleague ordered 40')
    expect(en).toContain('just now.')
    expect(en).toContain('1.5 ')
    expect(it).toContain('1,5 ')
    expect(it).toContain('1 minuto fa')
    expect(en.match(/comes twice/g)).toHaveLength(1)
  })

  it('an order that did not go yet is said as that; a thing on several orders is one sentence', () => {
    const { en, it } = justOrderedCheck([found({ draft: true }), found({ draft: true }), found({ orderId: 'po-11', number: 'SEED-PO-0011' }), found({ orderId: 'po-10', number: 'SEED-PO-0010' })])!.said!
    expect(en).toMatch(/^Seed Berta has 40 .+ of Zip black, 60 cm on an order that did not go yet \(SEED-PO-0012\), and on 2 more orders\. If you/)
    expect(it).toMatch(/^Seed Berta ha 40 .+ di Zip black, 60 cm su un ordine non ancora partito \(SEED-PO-0012\), e su altri 2 ordini\. Se la/)
  })
})
