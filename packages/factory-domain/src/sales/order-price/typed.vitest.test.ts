import { describe, expect, it } from 'vitest'
import { typedPrices } from './typed'

describe('a price is typed without VAT', () => {
  it('a business: as it is', () => {
    const prices = typedPrices({ withVat: false, rate: '22.00' })
    expect([prices.vatOnTop, prices.shown('620'), prices.onOrder('620')]).toEqual([null, '620', '620'])
  })
  it('a private customer: the order holds it with their VAT, the office reads and types it without', () => {
    const prices = typedPrices({ withVat: true, rate: '22.00' })
    expect(prices.vatOnTop).toBe('22.00')
    expect(Number(prices.onOrder('620'))).toBe(756.4)
    expect(Number(prices.shown('756.4'))).toBe(620)
  })
  it('a price of an older order that nobody typed again stays to the last digit', () => {
    const prices = typedPrices({ withVat: true, rate: '22.00' })
    const old = '799.99'
    expect(prices.shown(old)).toBe('655.73')
    expect(prices.onOrder(prices.shown(old), old)).toBe(old)
    // A price of ours with more digits is said whole, not rounded into another one.
    expect(prices.shown(prices.onOrder('333.33'))).toBe('333.33')
    expect(prices.shown(prices.onOrder('12.345'))).toBe('12.345')
  })
  it('a rate nobody knows: nothing is counted', () => {
    const prices = typedPrices({ withVat: true, rate: null })
    expect([prices.vatOnTop, prices.shown('620'), prices.onOrder('620')]).toEqual([null, '620', '620'])
  })
})
