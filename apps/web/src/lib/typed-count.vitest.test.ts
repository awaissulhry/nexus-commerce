import { describe, expect, it } from 'vitest'
import { NOT_A_COUNT, countProblem, typedCount } from './typed-count'

describe('typedCount: pieces a person types', () => {
  it('reads a whole number', () => {
    expect(typedCount('12')).toBe(12)
    expect(typedCount(' 0 ')).toBe(0)
  })
  it('an empty field is no number yet', () => expect(typedCount('  ')).toBeNull())
  it.each(['12,5', '12.5', '1.234', '-3', '12 pcs', '99999999999999999999'])('never makes another number out of %s', (text) => {
    expect(typedCount(text)).toBeUndefined()
  })
  it('says what to type: the whole number a text means, or how one is written', () => {
    expect(countProblem('1.200')).toBe('1.200 is not clear. For 1200 type 1200.')
    expect(countProblem('12,000')).toBe('12,000 is not clear. For 12000 type 12000.')
    expect(countProblem('1.234.567')).toBe('1.234.567 is not clear. For 1234567 type 1234567.')
    for (const text of ['12,5', '-3', '12 pcs', 'abc', '0.500']) expect(countProblem(text)).toBe(NOT_A_COUNT)
    expect(countProblem('')).toBe('Type a number. 0 means none.')
    for (const text of ['0', '12', ' 1200 ']) expect(countProblem(text)).toBeUndefined()
  })
})
