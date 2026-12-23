import { describe, expect, it } from 'vitest'
import { supplierChangeWords } from './words'

/** B-W2b-F15: Today's SUPPLIER_CHANGE row names a change of the supplier's website (B-W2b-F13a's COMPANY target). */
describe("a supplier's profile change in Today's words", () => {
  it('says what changed in words, never "addresses: 1, contacts: 0"', () => {
    const says = (addresses: number, contacts: number, website = false) => supplierChangeWords({ supplier: 'Seed Tannery', addresses, contacts, website }).sentence.text
    expect(supplierChangeWords({ supplier: 'Seed Tannery', addresses: 1, contacts: 0 }).sentence).toMatchObject({ key: 'SUPPLIER_CHANGE.WAITING', params: { supplier: 'Seed Tannery', changed: ['ADDRESS'] } })
    expect(says(1, 0)).toBe('Seed Tannery changed one address. Say if it is right.')
    expect(says(0, 0, true)).toBe('Seed Tannery changed the website. Say if it is right.')
    expect(says(2, 1, true)).toBe('Seed Tannery changed some addresses, one contact, the website. Say if it is right.')
  })
})
