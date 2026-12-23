import { describe, expect, it } from 'vitest'
import { customerSaid, toldApart, withoutCustomerWords } from './register-words'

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

  it('the mark is known after a line break and at the very beginning; two words of one customer go both', () => {
    expect(withoutCustomerWords('Seam open.\nThe customer: I was scared.', [])).toBe('Seam open.')
    expect(withoutCustomerWords('The customer: I was scared.', [])).toBe('')
    expect(withoutCustomerWords(`Line 10: Jacket, returned for defect.${customerSaid('my red one')}${customerSaid('Too small.')} ${line(20, null)}`, ['Too small.', 'my red one'])).toBe('Line 10: Jacket, returned for defect. Line 20: Jacket, returned for defect.')
  })
})

describe('words of ours that took in a customer’s text', () => {
  const SAID = 'My son fell and the zip was open.'
  it('all theirs, before ours, behind ours, on a line between ours: each is found', () => {
    expect(toldApart(SAID, [SAID])).toEqual({ ours: '', theirs: [SAID] })
    expect(toldApart(`${SAID} We saw a torn tape.`, [SAID])).toEqual({ ours: 'We saw a torn tape.', theirs: [SAID] })
    expect(toldApart(`Torn tape at the zip: ${SAID}`, [SAID])).toEqual({ ours: 'Torn tape at the zip', theirs: [SAID] })
    expect(toldApart(`Torn tape.\n${SAID.replace('fell ', 'fell\n')}\nLot 4.`, [SAID])).toEqual({ ours: 'Torn tape. Lot 4.', theirs: [SAID] })
    expect(toldApart('Returned: my red one', ['my red one', null, ' '])).toEqual({ ours: 'Returned', theirs: ['my red one'] })
  })
  it('a word of theirs inside a sentence of ours is ours, and words that the office wrote anew stay', () => {
    expect(toldApart('The zip tape is torn.', ['The zip'])).toEqual({ ours: 'The zip tape is torn.', theirs: [] })
    expect(toldApart('Tape torn at the left front seam.', [SAID])).toEqual({ ours: 'Tape torn at the left front seam.', theirs: [] })
    expect(toldApart('Why? (2x) broken. Ours.', ['Why? (2x) broken'])).toEqual({ ours: 'Ours.', theirs: ['Why? (2x) broken'] })
  })
})
