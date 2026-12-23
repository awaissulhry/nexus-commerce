import { describe, expect, it } from 'vitest'
import { customerSaid, onlyWordsOf, toldApart, withoutCustomerWords } from './register-words'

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
  const FELL = 'My son fell from the bike.'
  const OPEN = "The zip wasn't closed any more."
  const HURT = 'He hurt his left arm!'
  const SAID = `${FELL} ${OPEN} ${HURT}`
  const OURS = 'We saw a torn tape.'
  const apart = (words: string, said: readonly (string | null)[] = [SAID]) => toldApart(words, said)

  it('all theirs, before ours, behind ours, on a line between ours: each is found', () => {
    expect(apart(SAID)).toEqual({ ours: '', theirs: [SAID] })
    expect(apart(`${SAID} ${OURS}`)).toEqual({ ours: OURS, theirs: [SAID] })
    expect(apart(`Torn tape at the zip: ${SAID}`)).toEqual({ ours: 'Torn tape at the zip.', theirs: [SAID] })
    expect(apart(`Torn tape.\n${SAID.replace('fell ', 'fell\n')}\nLot 4.`)).toEqual({ ours: 'Torn tape. Lot 4.', theirs: [SAID] })
  })

  it.each([
    ['in quotes', `The customer writes “${SAID}” ${OURS}`, `The customer writes ${OURS}`],
    ['in Italian quotes', `Dice: «${SAID}» ${OURS}`, `Dice. ${OURS}`],
    ['in brackets', `${OURS} (${SAID})`, OURS],
    ['behind a dash', `${OURS} – ${SAID}`, OURS],
    ['a comma behind it', `${SAID.slice(0, -1)}, we saw a torn tape.`, 'we saw a torn tape.'],
    ['in capitals', `${SAID.toUpperCase()} ${OURS}`, OURS],
    ['another apostrophe and other signs at the ends', `My son fell from the bike! The zip wasn’t closed any more; he hurt his left arm. ${OURS}`, OURS],
    ['ours between theirs', `${FELL} ${OURS} ${OPEN} Lot 4. ${HURT}`, `${OURS} Lot 4.`],
    ['one of three left out', `${FELL} ${HURT} ${OURS}`, OURS],
    ['cut off at the end', `${OURS} ${FELL} The zip wasn't clo`, OURS],
  ])('found also %s', (_, words, ours) => {
    const found = apart(words)
    expect(found.ours).toBe(ours)
    expect(found.theirs.join(' ')).toMatch(/son fell/i)
  })

  it('a sentence that somebody changed is ours, only that one', () => {
    expect(apart(`${FELL} The zip was not closed any more. ${HURT} ${OURS}`)).toEqual({ ours: `The zip was not closed any more. ${OURS}`, theirs: [FELL, HURT] })
    expect(apart('Tape torn at the left front seam.')).toEqual({ ours: 'Tape torn at the left front seam.', theirs: [] })
  })

  it('a few words may be anybody’s: they stay in the finding, unless they are all there is', () => {
    expect(apart('Left sleeve: Torn. Lot 4.', ['Torn.'])).toEqual({ ours: 'Left sleeve: Torn. Lot 4.', theirs: [] })
    expect(apart('The zip tape is torn.', ['The zip'])).toEqual({ ours: 'The zip tape is torn.', theirs: [] })
    expect(apart('Torn', ['Torn.'])).toEqual({ ours: '', theirs: ['Torn'] })
    // A short one beside a long one of theirs goes with it.
    expect(apart(`Help me! ${FELL} ${OURS}`, [`Help me! ${FELL}`])).toEqual({ ours: OURS, theirs: [`Help me! ${FELL}`] })
    expect(apart(OURS, [null, ' ', '…'])).toEqual({ ours: OURS, theirs: [] })
  })

  it('of a text that was found, its short sentences go too; between two of ours alone they stay', () => {
    expect(apart('He wore the jacket on the motorway. Tape torn. My son died.', ['He wore the jacket on the motorway. My son died.'])).toEqual({ ours: 'Tape torn.', theirs: ['He wore the jacket on the motorway.', 'My son died.'] })
    expect(apart('Tape torn. I fell. Lot 4.', ['I fell. He wore the jacket on the motorway.'])).toEqual({ ours: 'Tape torn. I fell. Lot 4.', theirs: [] })
  })

  it('their words inside a sentence of ours are ours: its meaning never turns', () => {
    for (const [ours, theirs] of [
      ['It is not true that the seam opened by itself; it was cut.', 'The seam opened by itself.'],
      ['We checked that the zip was open at the top end.', 'The zip was open at the top end.'],
      ['We checked that the zip was open at the top end.', 'The zip was open.'],
      ['Nobody can say the seam opened by itself', 'The seam opened by itself.'],
      ["We don't think it's the seam that opened by itself.", "It's the seam. That opened by itself."],
    ] as const) expect(apart(ours, [theirs]), ours).toEqual({ ours, theirs: [] })
    // Set apart by a sign, it is theirs again.
    expect(apart('It is not true: the seam opened by itself. It was cut.', ['The seam opened by itself.'])).toEqual({ ours: 'It is not true. It was cut.', theirs: ['the seam opened by itself.'] })
  })

  it('the longest text (4,000 signs) of the shortest sentences is told apart in a moment, also when nothing of it is found', () => {
    const longest = { same: 'a. '.repeat(1_333), numbers: Array.from({ length: 1_000 }, (_, at) => `${at}.`).join('\n'), oneSentence: `${'a '.repeat(1_999).trim()}.` }
    for (const [name, text] of Object.entries(longest)) {
      // The best of five: the first runs warm the engine up, and the machine may do other work beside. Usually 30 to 110 ms; the fault it guards against took 79 s.
      const times = Array.from({ length: 5 }, () => {
        const started = performance.now()
        expect(apart(`${text} ${OURS}`, [text]).ours, name).toBe(OURS)
        return performance.now() - started
      })
      expect(Math.min(...times), name).toBeLessThan(500)
      expect(apart(`We say b ${text}`, [`${text} more`]).ours.startsWith('We say b'), name).toBe(true)
    }
  })

  it('a garment said by its codes, name, colour and size says nothing of the customer', () => {
    const garment = ['JKT-02', 'Track jacket', 'BLK', 'Black', 'size', '52']
    expect(onlyWordsOf('JKT-02 BLK, size 52', garment)).toBe(true)
    expect(onlyWordsOf('track jacket, black', garment)).toBe(true)
    expect(onlyWordsOf('my old black track jacket', garment)).toBe(false)
    expect(onlyWordsOf('anything', [null, undefined])).toBe(false)
  })

  it('signs of a search pattern and other letters are only letters', () => {
    expect(apart(`Why (2x) [$5] did it break? ${OURS}`, ['Why (2x) [$5] did it break?'])).toEqual({ ours: OURS, theirs: ['Why (2x) [$5] did it break?'] })
    expect(apart(`La cerniera s’è aperta di colpo. ${OURS}`, ["La cerniera s'è aperta di colpo"])).toEqual({ ours: OURS, theirs: ['La cerniera s’è aperta di colpo.'] })
  })
})
