import { describe, expect, it } from 'vitest'

import { typedNumber } from './typedNumber'

describe('a number typed in the record', () => {
  it('a decimal comma is a decimal point: 139,90 is 139.9, never 13990', () => {
    expect(typedNumber('139,90', true)).toEqual({ value: '139.9' })
    expect(typedNumber('139.90', true)).toEqual({ value: '139.9' })
    expect(typedNumber('1.234,56', true)).toEqual({ value: '1234.56' })
    expect(typedNumber('  ', true)).toEqual({ value: '' })
  })
  it('money that reads two ways is asked for, never guessed; a weight is the decimal it looks like', () => {
    expect(typedNumber('1.050', true)).toHaveProperty('problem', expect.stringContaining('1050 or as 1.05'))
    expect(typedNumber('1,234', false)).toEqual({ value: '1.234' })
  })
  it('words are no number, and nothing is saved', () => {
    expect(typedNumber('abc', false)).toHaveProperty('problem', expect.stringContaining('Nothing was saved'))
    expect(typedNumber('12,', false)).toHaveProperty('problem')
  })
})
