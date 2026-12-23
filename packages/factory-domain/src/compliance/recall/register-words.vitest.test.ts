import { describe, expect, it } from 'vitest'
import { customerSaid, withoutCustomerWords } from './register-words'

/** What of the register may go to an authority. Every name and word is made up. */

const NOTES = ['The zip pulled out.', 'The zip', null]
const line = (seq: number, note: string | null, condition = '') => `Line ${seq}: Jacket, returned for defect.${note ? customerSaid(note) : ''}${condition ? ` Condition: ${condition}` : ''}`

describe('for the authority: the finding without the customer', () => {
  it('takes out each word the customer said, also one that begins like another; the rest stays', () => {
    const entry = `Return RMA-2026-0001 ${line(10, NOTES[0]!)} ${line(20, NOTES[1]!)} ${line(30, null)}`
    expect(withoutCustomerWords(entry, NOTES)).toBe('Return RMA-2026-0001 Line 10: Jacket, returned for defect. Line 20: Jacket, returned for defect. Line 30: Jacket, returned for defect.')
    // An entry made before the inspection's note stayed on the return.
    expect(withoutCustomerWords(line(10, NOTES[0]!, 'Tape torn.'), NOTES)).toBe('Line 10: Jacket, returned for defect. Condition: Tape torn.')
  })

  it('a note that was changed since, or cut off, cannot be told apart any more: nothing after its mark goes out', () => {
    expect(withoutCustomerWords(`${line(10, 'Old words')} ${line(20, null)}`, ['Other words now'])).toBe('Line 10: Jacket, returned for defect.')
    // The note of today is the beginning of the one that stands there.
    expect(withoutCustomerWords(line(10, 'The zip and more'), ['The zip'])).toBe('Line 10: Jacket, returned for defect.')
    expect(withoutCustomerWords('The seam opened in a test.', [])).toBe('The seam opened in a test.')
  })

  it('signs of a search pattern in a note are only signs', () => {
    expect(withoutCustomerWords(line(10, 'Why? (2x) [$5]'), ['Why? (2x) [$5]'])).toBe('Line 10: Jacket, returned for defect.')
  })
})
