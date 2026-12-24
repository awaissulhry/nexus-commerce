import { describe, expect, it } from 'vitest'
import { NOT_AN_AMOUNT, amountError, typedAmount, typedCents } from './typed-money'

describe('money a person types', () => {
  it('reads a decimal comma as a decimal point, never as nothing', () => {
    expect(typedCents('25,90')).toBe(2590)
    expect(typedCents('25.90')).toBe(2590)
    expect(typedCents('€ 1.250,50')).toBe(125050)
    expect(typedCents('0,1')).toBe(10)
  })
  it('tells an empty field from one that is no amount', () => {
    expect(typedAmount('  ')).toBeNull()
    for (const text of ['abc', '-5', '12,', '1.050', '1,2,3']) expect(typedAmount(text)).toBeUndefined()
  })
  it('says both numbers a text can be, and each of them is taken', () => {
    expect(amountError('1.200')).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(amountError('1,050')).toBe('1,050 can be 1050 or 1,05. Type 1050 or 1,05.')
    // Typed again as 1,205 it would read two ways again.
    expect(amountError('1.205')).toBe('1.205 can be 1205 or 1,205. Type 1205 or 1,21.')
    for (const said of ['1200', '1,2', '1050', '1,05', '1205', '1,21']) expect(typedAmount(said), said).toBeTypeOf('number')
    expect(amountError('abc')).toBe(NOT_AN_AMOUNT)
    expect(amountError('abc', 'A number above 0')).toBe('A number above 0')
    for (const fine of ['', '25,90', '1.234,56']) expect(amountError(fine)).toBeUndefined()
  })
})
