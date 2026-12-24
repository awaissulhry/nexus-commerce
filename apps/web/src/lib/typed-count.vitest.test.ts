import { describe, expect, it } from 'vitest'
import { typedCount } from './typed-count'

describe('typedCount: pieces a person types', () => {
  it('reads a whole number', () => {
    expect(typedCount('12')).toBe(12)
    expect(typedCount(' 0 ')).toBe(0)
  })
  it('an empty field is no number yet', () => expect(typedCount('  ')).toBeNull())
  it.each(['12,5', '12.5', '1.234', '-3', '12 pcs', '99999999999999999999'])('never makes another number out of %s', (text) => {
    expect(typedCount(text)).toBeUndefined()
  })
})
