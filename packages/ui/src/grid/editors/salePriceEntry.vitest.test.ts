import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { salePriceEntry } from './salePriceEntry'

/** What the field holds after each key, as a person types `text` over a sale of 120. */
const typing = (text: string) => [...text].map((_, i) => salePriceEntry(text.slice(0, i + 1), 120).value)

describe('the sale price a person types', () => {
  it('takes a decimal comma and a decimal point', () => {
    expect(salePriceEntry('139,90', 120)).toEqual({ value: 139.9, problem: null })
    expect(salePriceEntry('139.90', 120)).toEqual({ value: 139.9, problem: null })
    expect(typing('139,90')).toEqual([1, 13, 139, 139, 139.9, 139.9])
  })
  it('keeps the price from before when the text is no clear price, never a keystroke on the way', () => {
    expect(typing('1.050').at(-1)).toBe(120)
    expect(salePriceEntry('1.200', 120).problem).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    for (const text of ['12a', '-5', '1,2,3']) expect(salePriceEntry(text, 120)).toMatchObject({ value: 120, problem: expect.stringContaining('not a price') })
  })
  it('ends the sale only when the field is empty', () => {
    expect(salePriceEntry('  ', 120)).toEqual({ value: null, problem: null })
    expect(salePriceEntry('x', null).problem).not.toBeNull()
  })
  // Chromium gives "13990" for a typed "139,90" in a number field (en-GB, en-US and it-IT).
  it('is not a number field', () => {
    expect(readFileSync(new URL('./SaleCellEditor.tsx', import.meta.url), 'utf8')).not.toContain('type="number"')
  })
})
