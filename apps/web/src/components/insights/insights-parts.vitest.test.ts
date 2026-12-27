/** "Buyers in numbers" and "Forecast" stand beside the four Insights tabs: their numbers are written the same way. */
import { describe, expect, it } from 'vitest'
import { formatCurrency, formatCurrencyCompact, formatDelta, formatNum, formatPct } from './format'

describe('one way to write a number in Insights', () => {
  it('money: the sign first, a comma for thousands', () => {
    expect(formatCurrency(19541, 'EUR')).toBe('€19,541')
    expect(formatCurrency(7205, 'EUR')).toBe('€7,205')
    expect(formatCurrency(-7205, 'EUR')).toBe('−€7,205')
    expect(formatCurrency(1200, 'GBP')).toBe('£1,200')
    expect(formatCurrencyCompact(19541, 'EUR')).toBe('€19.5K')
  })
  it('what nobody knows is not 0', () => {
    expect(formatCurrency(null, 'EUR')).toBe('Not known')
    expect(formatCurrency(0, 'EUR')).toBe('€0')
  })
  it('counts and shares', () => {
    expect(formatNum(22138)).toBe('22,138')
    expect(formatPct(98.3)).toBe('98.3 %')
    expect(formatPct(0)).toBe('0.0 %')
    expect(formatPct(null)).toBe('—')
    expect(formatDelta(12.34)).toEqual({ label: '+12.3 %', sign: '+' })
    expect(formatDelta(-12.34)).toEqual({ label: '−12.3 %', sign: '' })
    expect(formatDelta(0.2)).toEqual({ label: 'same', sign: '' })
  })
})
