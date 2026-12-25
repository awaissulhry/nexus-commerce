/** The pages behind a link: words, days, their numbers, the reason that goes to the buyer. All names are invented. */
import { describe, expect, it } from 'vitest'
import { countWords, dayWords, moneyWords, publicLang, reasonForBuyer, WORDS } from './publicWords'
import { columnsThatFit, numberWords } from './PublicOrder'

describe('the page of a supplier', () => {
  it('every language has every word, and the same four reasons', () => {
    for (const lang of ['it', 'zh'] as const) {
      expect(Object.keys(WORDS[lang])).toEqual(Object.keys(WORDS.en))
      expect(WORDS[lang].reasons).toHaveLength(WORDS.en.reasons.length)
      for (const [key, value] of Object.entries(WORDS[lang])) expect([key, String(value).includes('{company}')]).toEqual([key, String(WORDS.en[key as 'yes']).includes('{company}')])
    }
    expect([publicLang('it'), publicLang('xx'), publicLang(undefined)]).toEqual(['it', 'en', 'en'])
  })
  it('🔴 a day is the same day everywhere: midnight in London is not the day before', () => {
    expect([dayWords('2027-02-14T00:00:00.000Z', 'en'), dayWords('2027-02-14T00:00:00.000Z', 'en', false), dayWords('2027-02-14T00:00:00.000Z', 'it'), dayWords('2027-02-14T00:00:00.000Z', 'zh', false)]).toEqual(['14 Feb 2027', '14 Feb', '14 feb 2027', '2月14日'])
  })
  it('the buyer reads the reason in English, whatever language was pressed', () => {
    expect([reasonForBuyer(1, ''), reasonForBuyer(1, ' fino a marzo '), reasonForBuyer(3, ''), reasonForBuyer(3, 'x')]).toEqual(['Not enough time', 'Not enough time: fino a marzo', 'Other reason', 'x'])
  })
  it('their number once when it is the same, once with the size when only the size differs, else for each size', () => {
    const c = (label: string, theirNumber: string | null) => ({ label, theirNumber })
    expect(numberWords([c('S', 'F-9'), c('M', 'F-9')], 'T', '+ size')).toBe('F-9')
    expect(numberWords([c('S', 'F-9-S'), c('M', 'F-9-m')], 'T', '+ size')).toBe('F-9-… + size')
    expect(numberWords([c('S', 'A1'), c('M', 'B7')], 'T', '+ size')).toBeNull()
    expect(numberWords([c('S', null), c('M', null)], 'T', '+ size')).toBeUndefined()
    expect(numberWords([c('S', 'T')], 'T', '+ size')).toBeUndefined()
  })
})

describe('numbers and money on the page of a supplier', () => {
  const plain = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ')
  it('🔴 "1,200 pezzi" is one and a bit in Italian: numbers and money are written the way of the page', () => {
    expect([countWords(1200, 'it'), countWords(1200, 'en')]).toEqual(['1.200', '1,200'])
    expect([moneyWords(406_800, 'EUR', 'it'), moneyWords(406_800, 'EUR', 'en')].map(plain)).toEqual(['4.068,00 €', '€4,068.00'])
    expect(plain(moneyWords(1420, 'USD', 'zh'))).toContain('14.20')
  })
  it('one piece is one piece', () => expect([WORDS.en.piece, WORDS.it.piece, WORDS.zh.piece]).toEqual(['piece', 'pezzo', '件']))
})

describe('🔴 the sizes of an order stand whole, whatever they cost', () => {
  const col = (label: string, quantity: number, each = '€41.00') => ({ label, quantity, each })
  it('as many side by side as fit; the others go on under them', () => {
    const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Total'].map((l) => col(l, 40))
    expect([columnsThatFit(sizes, true), columnsThatFit(sizes, true, true), columnsThatFit(sizes, false, true)]).toEqual([7, 7, 13])
    // "€1,234.00" needs more room than a seventh of a phone.
    expect(columnsThatFit([col('M', 40, '€1,234.00'), col('Total', 40, 'each')], true, true)).toBe(5)
    expect(columnsThatFit([col('M', 12_000), col('Total', 120_000)], true)).toBe(4)
  })
})
