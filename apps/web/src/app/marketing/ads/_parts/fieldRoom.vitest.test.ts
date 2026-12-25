import { describe, expect, it } from 'vitest'
import { fieldRoom } from './fieldRoom'

describe('the field of a number', () => {
  it('keeps its size for a usual number, and grows with a long one', () => {
    expect([fieldRoom(''), fieldRoom('35'), fieldRoom('1234.50'), fieldRoom('999999')]).toEqual([undefined, undefined, undefined, undefined])
    expect([fieldRoom('99999.99'), fieldRoom('999999999'), fieldRoom('999999999', true)]).toEqual([106, 118, 128])
  })
})
