import { describe, expect, it } from 'vitest'
import { holidaysOf, nextWorkday, nth, publicDays, salesByRule, taxDays } from './public-days.js'

const day = (list: Array<{ key: string; from: string }>, key: string) => list.find((d) => d.key === key)?.from

describe('days by their rule', () => {
  it('🔴 the sales of 2027 as the law and the regions say; France also when the second Wednesday is late', () => {
    expect(day(salesByRule('IT', 2027), 'sales-IT-winter-2027')).toBe('2027-01-05')
    expect(day(salesByRule('FR', 2027), 'sales-FR-winter-2027')).toBe('2027-01-06')
    expect(day(salesByRule('FR', 2027), 'sales-FR-winter-end-2027')).toBe('2027-02-02')
    // 2025: the second Wednesday was 8 January, the last Wednesday of June the 25th.
    expect([day(salesByRule('FR', 2025), 'sales-FR-winter-2025'), day(salesByRule('FR', 2025), 'sales-FR-summer-2025')]).toEqual(['2025-01-08', '2025-06-25'])
    expect(day(salesByRule('IT', 2025), 'sales-IT-winter-2025')).toBe('2025-01-03')
    expect(day(salesByRule('DE', 2027), 'sales-DE-winter-2027')).toBe('2027-01-25')
  })
  it('🔴 tax days move to the next working day; August waits until the 20th', () => {
    const tax = taxDays([2027], 'IT')
    expect([day(tax, 'vat-2027-01'), day(tax, 'vat-2027-02'), day(tax, 'intrastat-2027-01'), day(tax, 'oss-2027-01'), day(tax, 'vat-2027-08')]).toEqual(['2027-01-18', '2027-02-16', '2027-01-25', '2027-01-31', '2027-08-20'])
    expect(day(taxDays([2026], 'IT'), 'vat-advance-2026')).toBe('2026-12-28')
    expect(taxDays([2027], 'DE').every((d) => d.key.startsWith('oss-'))).toBe(true)
    expect(nextWorkday('2027-05-01')).toBe('2027-05-03')
  })
  it('one line for a holiday of many countries; the long holidays of suppliers only for who buys there', () => {
    const all = publicDays([2027], ['IT', 'ES'], 'IT', new Map([['CN', 2]]))
    expect(all.filter((d) => d.from === '2027-01-06' && d.kind === 'carrier')).toMatchObject([{ text: 'Epiphany: no pick-up', detail: expect.stringContaining('Italy, Spain') }])
    expect(day(all, 'chinese-new-year-2027')).toBe('2027-02-06')
    expect(day(all, 'ramadan-2027')).toBeUndefined()
    expect(day(all, 'black-friday-2027')).toBe('2027-11-26')
    expect(holidaysOf('DE', 2027).find((h) => h.name === 'Whit Monday')?.day).toBe('2027-05-17')
    expect(nth(2027, 6, 3, -1)).toBe('2027-06-30')
  })
})
