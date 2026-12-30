import { describe, expect, it } from 'vitest'
import { wholeAround } from './whole'

describe('what is ordered only whole', () => {
  it('names the two whole numbers around half a hide; a length, an area and a roll have parts', () => {
    expect(wholeAround('3.5', 'HIDE')).toEqual({ less: '3', more: '4' })
    expect(wholeAround('0.5', 'PCS')).toEqual({ less: '0', more: '1' })
    for (const [quantity, uom] of [['3.0000', 'HIDE'], ['3.5', 'M'], ['3.5', 'FT2'], ['0.5', 'ROLL'], ['', 'PCS'], ['abc', 'PCS']] as const) expect(wholeAround(quantity, uom)).toBeNull()
  })
})
