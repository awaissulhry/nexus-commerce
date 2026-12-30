import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { absAmount, belowZero, decimalOf, decimalSumOf, euroWords, plainAmount, sameAmount, sumAmounts } from './decimal-sum'
import { sums } from '../testing/sums'

/**
 * owr-s4-3 — the ONE grammar of a typed money cell (S4's agreed grid now, the Prices sheet in owr-s4-4): a number or a sum, worked out in
 * Decimal (never a JavaScript number on money), only the result kept.
 */
/** Intl's no-break spaces as plain spaces (lib/i18n/format-money.vitest.test.ts does the same). */
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ')

describe('owr-s4-3 — decimalSumOf', () => {
  it('a number or a sum is its value with two decimals, exactly', () => {
    expect(decimalSumOf('=480+20')).toEqual({ kind: 'value', value: '500.00' })
    expect(decimalSumOf('480+20')).toEqual({ kind: 'value', value: '500.00' })
    expect(decimalSumOf('0.1+0.2')).toEqual({ kind: 'value', value: '0.30' })
    expect(decimalSumOf('3*150')).toEqual({ kind: 'value', value: '450.00' })
    expect(decimalSumOf('3×150')).toEqual({ kind: 'value', value: '450.00' })
    expect(decimalSumOf('(500+20)/2')).toEqual({ kind: 'value', value: '260.00' })
    expect(decimalSumOf('2/3')).toEqual({ kind: 'value', value: '0.67' })
    expect(decimalSumOf('10,5')).toEqual({ kind: 'value', value: '10.50' })
    expect(decimalSumOf(' 38 ')).toEqual({ kind: 'value', value: '38.00' })
    expect(decimalSumOf('.5')).toEqual({ kind: 'value', value: '0.50' })
  })

  it('reads a number as the lines grid does: one that can be read two ways is never guessed (s4)', () => {
    const value = (text: string) => decimalSumOf(text)
    for (const text of ['1.200', '1,200', '=1.200+50', '50+1,200']) expect(value(text), text).toEqual({ kind: 'unclear', whole: '1200', decimal: '1.200' })
    for (const [text, reads] of [['1.234,50', '1234.50'], ['1,234.50', '1234.50'], ['1.234.567', '1234567.00'], ['=1.234,50+50', '1284.50'], ['480.00', '480.00'], ['480,5', '480.50'], ['0.125', '0.13'], [',5', '0.50']] as const) expect(value(text), text).toEqual({ kind: 'value', value: reads })
    for (const text of ['1.2,3.4', '1,2.3,4', '5.', '1.20.3']) expect(value(text), text).toEqual({ kind: 'bad' })
  })

  it('a minus stays (the caller refuses it with its own words)', () => {
    expect(decimalSumOf('-5')).toEqual({ kind: 'value', value: '-5.00' })
    expect(decimalSumOf('=480-500')).toEqual({ kind: 'value', value: '-20.00' })
  })

  it('nothing typed is empty; anything else that is not a number or a sum is bad', () => {
    expect(decimalSumOf('')).toEqual({ kind: 'empty' })
    expect(decimalSumOf('   ')).toEqual({ kind: 'empty' })
    expect(decimalSumOf('=')).toEqual({ kind: 'empty' })
    for (const text of ['abc', '5/0', '5+', '(5+2', '1e3', sums('€ 5'), '5..2', '2 2']) expect(decimalSumOf(text), text).toEqual({ kind: 'bad' })
  })
})

describe('owr-s4-3 — money in words and in a field', () => {
  it('a price in words as the design writes it: cents only when there are some, per language', () => {
    expect(euroWords('38.00', 'en')).toBe(sums('€ 38'))
    expect(euroWords('38.5', 'en')).toBe(sums('€ 38.50'))
    expect(euroWords('1250.000000', 'en')).toBe(sums('€ 1,250'))
    // owr-s4-4: through the ONE money writer (lib/i18n/format formatMoney, owr-b-10): Italian as Intl it-IT (moved pin, was "€ 1.250,50").
    expect(plain(euroWords('1250.5', 'it'))).toBe('1250,50 €')
    expect(plain(euroWords('38', 'it'))).toBe('38 €')
    expect(euroWords('999999', 'en')).toBe(sums('€ 999,999'))
    expect(euroWords(null, 'en')).toBe('—')
    expect(euroWords('not money', 'en')).toBe('—')
  })

  it('two decimal strings of one amount are the same; a field shows the amount without trailing zeros', () => {
    expect(sameAmount('38', '38.000000')).toBe(true)
    expect(sameAmount(null, null)).toBe(true)
    expect(sameAmount('38', null)).toBe(false)
    expect(sameAmount('0.30', '0.3')).toBe(true)
    expect(plainAmount('520.000000')).toBe('520')
    expect(plainAmount('38.50')).toBe('38.5')
    expect(plainAmount(null)).toBe('')
    expect(decimalOf('12.5')?.toFixed(2)).toBe('12.50')
    expect(decimalOf('12,5')).toBeNull()
  })

  it('owr-s4-4: sums, signs and sizes of amounts in Decimal (0.10 + 0.20 = 0.30, exactly)', () => {
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30')
    expect(sumAmounts(['480.00', null, '520'])).toBe('1000.00')
    expect(sumAmounts([null, undefined])).toBeNull()
    expect(sumAmounts(['-40.00', '10'])).toBe('-30.00')
    expect(absAmount('-40.00')).toBe('40.00')
    expect(absAmount(null)).toBeNull()
    expect(belowZero('-0.01')).toBe(true)
    expect(belowZero('0.00')).toBe(false)
    expect(belowZero(null)).toBe(false)
  })

  it('money wall: no JavaScript number on money in this file (no Number(), no parseFloat)', () => {
    const source = readFileSync(new URL('./decimal-sum.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/\bNumber\(/)
    expect(source).not.toMatch(/parseFloat/)
    expect(source).not.toMatch(/\bnew Function\b|\beval\(/)
  })
})
