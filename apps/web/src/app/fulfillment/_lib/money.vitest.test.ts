import { describe, expect, it } from 'vitest'
import { NO_MONEY, centsWords, moneyWords } from './money'

describe('moneyWords (R6: the one money helper)', () => {
  it('the boards’ euro: sign first, thousands comma, two decimals', () => {
    expect(moneyWords(1347, 'EUR')).toBe('€1,347.00')
    expect(moneyWords(6.2, 'EUR')).toBe('€6.20')
    expect(moneyWords(0, 'EUR')).toBe('€0.00')
    expect(moneyWords(-39.9, 'EUR')).toBe('-€39.90')
    expect(moneyWords(1234567.891, 'EUR')).toBe('€1,234,567.89')
  })

  it('no currency is EUR; a lower-case code is read', () => {
    expect(moneyWords(5.92)).toBe('€5.92')
    expect(moneyWords(5.92, null)).toBe('€5.92')
    expect(moneyWords(5.92, 'eur')).toBe('€5.92')
  })

  it('each other currency with its own sign', () => {
    expect(moneyWords(12.5, 'GBP')).toBe('£12.50')
    expect(moneyWords(9, 'USD')).toBe('$9.00')
    expect(moneyWords(1347, 'PLN')).toBe('zł\u00a01,347.00')
    expect(moneyWords(99, 'SEK')).toBe('kr\u00a099.00')
    expect(moneyWords(99, 'CHF')).toBe('CHF\u00a099.00')
  })

  it('a code Intl does not know: the number, then the code', () => {
    expect(moneyWords(1347, 'XYZ1')).toBe('1,347.00 XYZ1')
  })

  it('no amount is "—"; a numeric string is read', () => {
    expect(NO_MONEY).toBe('—')
    expect(moneyWords(null, 'EUR')).toBe('—')
    expect(moneyWords(undefined)).toBe('—')
    expect(moneyWords('', 'EUR')).toBe('—')
    expect(moneyWords(Number.NaN, 'EUR')).toBe('—')
    expect(moneyWords('228.9', 'EUR')).toBe('€228.90')
  })

  it('decimals: whole for a monthly saving, auto for a threshold', () => {
    expect(moneyWords(1234.56, 'EUR', { decimals: 'whole' })).toBe('€1,235')
    expect(moneyWords(500, 'EUR', { decimals: 'auto' })).toBe('€500')
    expect(moneyWords(99.9, 'EUR', { decimals: 'auto' })).toBe('€99.90')
  })
})

describe('centsWords', () => {
  it('cents to the same words; none "—"', () => {
    expect(centsWords(173600)).toBe('€1,736.00')
    expect(centsWords(684, 'EUR')).toBe('€6.84')
    expect(centsWords(35464, 'EUR', { decimals: 'whole' })).toBe('€355')
    expect(centsWords(null)).toBe('—')
    expect(centsWords(undefined)).toBe('—')
  })
})
