import { describe, expect, it } from 'vitest'
import { askSpeaksOf, orderPriceStateOf, priceBackHeld, type PricedLine } from './rules'

const line = (price: string | null, agreed = false): PricedLine => ({ lineId: `line-${price ?? 'none'}`, price, agreed })

describe('where the price of an order stands', () => {
  it('one line without a price: it is missing, whatever was asked before', () => {
    expect(orderPriceStateOf([line('620'), line(null)], null)).toBe('MISSING')
    expect(orderPriceStateOf([line('620'), line(null)], { status: 'APPROVED', prices: ['620'] })).toBe('MISSING')
  })
  it('priced: agreed before, set by us, waiting for the customer, yes, too high', () => {
    expect(orderPriceStateOf([line('620', true)], null)).toBe('AGREED')
    expect(orderPriceStateOf([line('620', true), line('58')], null)).toBe('SET')
    const asked = (status: 'OPEN' | 'APPROVED' | 'REFUSED' | 'WITHDRAWN' | 'EXPIRED') => orderPriceStateOf([line('620.000000')], { status, prices: ['620'] })
    expect([asked('OPEN'), asked('APPROVED'), asked('REFUSED'), asked('WITHDRAWN'), asked('EXPIRED')]).toEqual(['WAITS', 'YES', 'TOO_HIGH', 'SET', 'SET'])
  })
  it('an answer counts only for the prices that were asked', () => {
    expect(orderPriceStateOf([line('600')], { status: 'REFUSED', prices: ['620'] })).toBe('SET')
    expect(orderPriceStateOf([line('700')], { status: 'APPROVED', prices: ['620'] })).toBe('SET')
    expect(askSpeaksOf([line('620'), line('58')], { prices: ['58', '620'] })).toBe(true)
  })
  it('an order with no line to price is not missing one', () => {
    expect(orderPriceStateOf([], null)).toBe('SET')
  })
})

describe('a price just given, taken back', () => {
  const facts = { answered: false, unchanged: true, confirmed: false, hadNone: true }
  it('until the customer answers or somebody types another; on a confirmed order only when there was one before', () => {
    expect(priceBackHeld(facts)).toBeNull()
    expect(priceBackHeld({ ...facts, confirmed: true, hadNone: false })).toBeNull()
    expect(priceBackHeld({ ...facts, answered: true })?.en).toContain('answered already')
    expect(priceBackHeld({ ...facts, unchanged: false })?.en).toContain('changed after')
    expect(priceBackHeld({ ...facts, confirmed: true })?.en).toContain('confirmed')
  })
})
