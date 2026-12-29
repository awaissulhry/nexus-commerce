import { describe, expect, it } from 'vitest'
import { isMoneyKey, moneyOfText, moneyReadsTwoWays } from './typed-money.js'

describe('money that reaches the server as text', () => {
  it('🔴 "1.200" and "1,200" are asked: they were a price of 1.20', () => {
    expect(moneyReadsTwoWays('1.200')).toBe('1.200 can be 1200 or 1,2. Type 1200 or 1,2.')
    expect(moneyReadsTwoWays('€ 1,205')).toBe('€ 1,205 can be 1205 or 1,205. Type 1205 or 1,21.')
    for (const text of ['1.200', '1,200', '-1.200']) expect(moneyOfText(text)).toBeNaN()
    // A number is a number, and these read one way.
    for (const value of [1.2, 1200, '1200', '12,50', '0.500', '1.234,56', '1.234.567', null]) expect(moneyReadsTwoWays(value)).toBeNull()
  })
  it('reads every clear amount, and nothing else', () => {
    expect(['12,50', '12.50', '€ 1.234,56', '1,234.56', '1.234.567', '-2,5', '1200 EUR', 99.9].map(moneyOfText)).toEqual([12.5, 12.5, 1234.56, 1234.56, 1_234_567, -2.5, 1200, 99.9])
    for (const text of ['', 'abc', '12,', '1.234.56', '1,2,3', null]) expect(moneyOfText(text)).toBeNaN()
  })
  it('knows the money columns by their keys', () => {
    for (const key of ['basePrice', 'costPrice', 'price', 'list_price', 'purchasable_offer__our_price', 'compareAtPrice', 'bestOfferCeiling']) expect(isMoneyKey(key), key).toBe(true)
    for (const key of ['weightValue', 'item_weight', 'packageLength', 'minMargin', undefined]) expect(isMoneyKey(key)).toBe(false)
  })
})
