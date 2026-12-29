import { describe, expect, it } from 'vitest'
import { quantityInField, readQuantity, readTwoWays } from './typed-quantity'

describe('a typed quantity', () => {
  it('is read in either language, with or without a mark for thousands', () => {
    const read = { '12,5': '12.5', '12.5': '12.5', '1250': '1250', '1.250,5': '1250.5', '1,250.5': '1250.5', '1.250.000': '1250000', '1,2500': '1.2500', '0,125': '0.125', ' 1 250 ': '1250', '1000,125': '1000.125' }
    for (const [typed, value] of Object.entries(read)) expect(readQuantity(typed), typed).toBe(value)
  })
  it('is never guessed: one mark and three digits could be a thousand or one and a bit', () => {
    for (const typed of ['1,250', '1.250', '999.999']) expect(readQuantity(typed), typed).toBeNull()
    expect(readTwoWays('1,250')).toEqual({ small: '1,2500', large: '1250' })
    expect([readTwoWays('0,125'), readTwoWays('12,5'), readTwoWays('1250')]).toEqual([null, null, null])
  })
  it('has as many decimals as its field takes: four, or six for a cost', () => {
    expect([readQuantity('0,123456'), readQuantity('0,123456', 6), readQuantity('1.250,123456', 6), readQuantity('0,1234567', 6), readQuantity('1.250', 6)]).toEqual([null, '0.123456', '1250.123456', null, null])
  })
  it('is no number at all', () => {
    for (const typed of ['', 'x', '-1', '1,2,3', '1.25,5.1', '1,250,5', '1.23456']) expect(readQuantity(typed), typed).toBeNull()
  })
  it('comes back from its field as it was, whatever is stored', () => {
    for (const locale of ['it', 'en'] as const) for (const stored of ['1250.0000', '1250.5000', '1.2500', '1.1250', '12.0000', '0.1250', '999.9990', '7']) expect(Number(readQuantity(quantityInField(stored, locale))), `${locale} ${stored}`).toBe(Number(stored))
    expect([quantityInField('1250.5000', 'it'), quantityInField('1.1250', 'en'), quantityInField(null, 'en')]).toEqual(['1250,5', '1.1250', ''])
  })
})
