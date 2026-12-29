import { describe, expect, it } from 'vitest'
import { boxRoom, fieldRoom } from './fieldRoom'

describe('the field of a number', () => {
  it('keeps its size for a usual number, and grows with a long one', () => {
    expect([fieldRoom(''), fieldRoom('35'), fieldRoom('1234.50'), fieldRoom('999999')]).toEqual([undefined, undefined, undefined, undefined])
    expect([fieldRoom('99999.99'), fieldRoom('999999999'), fieldRoom('999999999', true)]).toEqual([106, 118, 128])
  })
})
describe('the box with − and +', () => {
  it('is as it is drawn up to five digits, and grows for a longer one, not without end', () => {
    expect(['', '900', '45,55', '99999', '999999', '9999999', '9'.repeat(40)].map(boxRoom)).toEqual([undefined, undefined, undefined, undefined, 56, 64, 160])
  })
})
