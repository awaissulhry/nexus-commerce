import { describe, expect, it } from 'vitest'

import { acceptNumberEdit, isNumberDraft, NO_SUMS_MESSAGE, NUMBER_ONLY_MESSAGE, numberCommitText, numberStart, startsSum } from './numberEntry'

/* R-47 (2026-09-23) — a number cell never loses its value to a stray letter. The rule is pure; the editor wires it. */
describe('numberStart — how a number editor opens', () => {
  it('a digit, a sign or a decimal separator starts a new number (typing replaces)', () => {
    for (const key of ['7', '-', '+', '.', ',']) {
      expect(numberStart({ eventKey: key, stored: '105', allowFormula: true })).toEqual({ text: key, touched: true, refused: false })
    }
  })

  it('a LETTER is refused and the stored value is kept, untouched (an untouched open never writes)', () => {
    expect(numberStart({ eventKey: 'Q', stored: '105', allowFormula: true })).toEqual({ text: '105', touched: false, refused: true })
    expect(numberStart({ eventKey: 'a', stored: '0', allowFormula: false })).toEqual({ text: '0', touched: false, refused: true })
  })

  it('e and a space are refused too — the letter that looks like part of a number, and the key that would open empty', () => {
    expect(numberStart({ eventKey: 'e', stored: '12', allowFormula: true }).refused).toBe(true)
    expect(numberStart({ eventKey: ' ', stored: '12', allowFormula: true }))
      .toEqual({ text: '12', touched: false, refused: true })
  })

  it('= is the formula switch where formulas are available (#775), and refused where they are not', () => {
    expect(numberStart({ eventKey: '=', stored: '105', allowFormula: true })).toEqual({ text: '=', touched: true, refused: false })
    expect(numberStart({ eventKey: '=', stored: '105', allowFormula: false })).toEqual({ text: '105', touched: false, refused: true })
  })

  it('F2 / Enter / double-click (no key) open on the stored value, untouched', () => {
    expect(numberStart({ eventKey: null, stored: '105', allowFormula: true })).toEqual({ text: '105', touched: false, refused: false })
    expect(numberStart({ eventKey: 'F2', stored: '105', allowFormula: true })).toEqual({ text: '105', touched: false, refused: false })
    expect(numberStart({ eventKey: undefined, stored: '=a+b', allowFormula: true }).text).toBe('=a+b')
  })
})

describe('acceptNumberEdit — every later edit judged whole', () => {
  it('keeps a number, or the beginning of one', () => {
    for (const next of ['', '1', '-', '.', '1.', '12,5', '-0.5', '1e', '1e-', '1e-7', ' 7.5 ']) {
      expect(acceptNumberEdit('1', next, false)).toEqual({ text: next, refused: false })
    }
  })

  it('refuses a letter, a second decimal separator and a pasted word — the text stays', () => {
    for (const next of ['1a', 'Q', 'e', '1.2.3', 'abc', '1 0', '--1']) {
      expect(acceptNumberEdit('1', next, true)).toEqual({ text: '1', refused: true })
    }
  })

  it('a formula draft passes only where formulas are available', () => {
    expect(acceptNumberEdit('105', '=105', true)).toEqual({ text: '=105', refused: false })
    expect(acceptNumberEdit('105', '=105', false)).toEqual({ text: '105', refused: true })
  })
})

describe('isNumberDraft', () => {
  it('an exponent needs a mantissa digit', () => {
    expect(isNumberDraft('e5')).toBe(false)
    expect(isNumberDraft('.e5')).toBe(false)
    expect(isNumberDraft('2e5')).toBe(true)
    expect(isNumberDraft('.5e3')).toBe(true)
  })
})

describe('numberCommitText', () => {
  it('writes a decimal comma as a point, trims, and leaves a formula untouched', () => {
    expect(numberCommitText('12,5')).toBe('12.5')
    expect(numberCommitText(' 7 ')).toBe('7')
    expect(numberCommitText('=SUM(a, b)')).toBe('=SUM(a, b)')
  })
})

describe('thousands separators (a price typed as 1.234,56 was stored as 1.23456)', () => {
  /** Letter by letter, as a person types it. */
  const typed = (text: string) => numberCommitText([...text].reduce((prev, letter) => acceptNumberEdit(prev, prev + letter, false).text, ''))
  it('reads both ways of writing them', () => {
    expect(typed('1.234,56')).toBe('1234.56')
    expect(typed('1,234.56')).toBe('1234.56')
    expect(typed('-12.345,6')).toBe('-12345.6')
    expect(typed('1.234.567')).toBe('1234567')
    expect(typed('1.234.567,89')).toBe('1234567.89')
  })
  it('one separator alone stays the decimal one', () => {
    expect(typed('1.234')).toBe('1.234')
    expect(typed('139,90')).toBe('139.90')
  })
  it('a separator in the wrong place is still refused', () => {
    expect(acceptNumberEdit('1.23', '1.23,', false)).toEqual({ text: '1.23', refused: true })
    expect(acceptNumberEdit('1.234,5', '1.234,5.', false).refused).toBe(true)
    expect(numberCommitText('1.234.5')).toBe('1.234.5')
  })
})

it('a sign of a sum is told apart from a stray letter, in a keystroke and in a paste', () => {
  expect([['10', '10*'], ['10', '10+'], ['105', '=105'], ['10', '10-5'], ['', '=10*2'], ['20', '20%']].map(([prev, next]) => startsSum(prev!, next!))).toEqual([true, true, true, true, true, true])
  expect([['10', '10q'], ['1.2', '1.2.'], ['1-2', '1-2a']].map(([prev, next]) => startsSum(prev!, next!))).toEqual([false, false, false])
  expect(NO_SUMS_MESSAGE).toMatch(/does not calculate/)
})

it('the refusal is stated in one sentence', () => {
  expect(NUMBER_ONLY_MESSAGE).toBe('Numbers only — the value was kept.')
})
