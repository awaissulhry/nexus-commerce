/** The choice of Amazon's product type and eBay's category in its new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { choicesOf, found, listNote, ROWS } from './productTypes'

const item = (productType: string, displayName: string, more = {}) => ({ productType, displayName, bundled: false, ...more })
describe('product types', () => {
  it('finds by name and by code', () => {
    const all = [item('OUTERWEAR', 'Jackets and coats'), item('GLOVES', 'Gloves')]
    expect([found(all, 'jacket').length, found(all, 'glov').length, found(all, ' ').length, found(all, 'zz').length]).toEqual([1, 1, 2, 0])
  })
  it('a row says the code, how sure eBay is, and that the list is the short one', () => {
    expect(choicesOf([item('177104', 'Jackets', { matchPercentage: 86.4 }), item('GLOVES', 'GLOVES', { bundled: true }), item('A', 'A')]).map((one) => one.trailing)).toEqual(['177104 · 86 % sure', 'from the short list of Nexus', undefined])
  })
  it('a long list is cut, and says so', () => {
    const many = Array.from({ length: 1875 }, (_, i) => item(`T${i}`, `Type ${i}`))
    expect([choicesOf(many).length, listNote(1875, 1875, false), listNote(12, 1875, false), listNote(12, 12, true), listNote(0, 5, false)]).toEqual([ROWS, 'The first 100 of 1,875. Type to find more.', '12 of 1,875', undefined, undefined])
  })
})
