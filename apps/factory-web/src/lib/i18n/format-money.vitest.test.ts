import { describe, expect, it } from 'vitest'
import { currencyPlaces, formatLegalMoney, formatMoney, formatNumber } from './format'
import { csvOf } from '../../areas/_shared/stock/model'
import { money as financeMoney, unitPrice as financeUnitPrice } from '../../areas/finance/_shared/model'
import { moneyText as receivablesMoney } from '../../areas/finance/receivables/model'
import { moneyText as payrollMoney } from '../../areas/people/payroll/model'
import { legalMoney, money as quoteMoney } from '../../areas/sales/quotes/model'
import { moneyWriter as documentsMoney } from '../../portal/customer/documents/words'
import { sums } from '../testing/sums'

/**
 * owr-b-10 step 10.1 — the ONE money rule (design `prototype/js/sheet.js:8` eur(); legal twin `prototype/js/cost.js:18` eur2).
 * English: sign · space · en-GB number, the cents only when the amount has them. Italian: Intl it-IT. Legal: always the cents.
 * Intl writes a no-break space (U+00A0) in Italian; `plain` turns it into a plain space so a pin reads as the screen does.
 */
const plain = (text: string): string => text.replace(/[  ]/g, ' ')

describe('owr-b-10 formatMoney — the design’s eur()', () => {
  it('English: € · a space · the number; no cents on a whole amount ("€ 560", "€ 1,080")', () => {
    expect(formatMoney(560, 'EUR', 'en')).toBe(sums('€ 560'))
    expect(formatMoney(1080, 'EUR', 'en')).toBe(sums('€ 1,080'))
    expect(formatMoney(0, 'EUR', 'en')).toBe(sums('€ 0'))
  })

  it('the sign and its number never part at the end of a line; a file and the clipboard get the plain blank', () => {
    expect(formatMoney(128450.75, 'EUR', 'en')).toBe('€\u00a0128,450.75')
    expect(formatMoney(128450.75, 'EUR', 'it')).toBe('128.450,75\u00a0€')
    expect(csvOf(['total'], [[formatMoney(1250, 'EUR', 'en')], [formatMoney(1250, 'EUR', 'it')]])).toBe('total\n"€ 1,250"\n1250 €')
  })

  it('English: an amount with cents keeps both places ("€ 4,099.20", "€ 12.50", never "€ 12.5")', () => {
    expect(formatMoney(4099.2, 'EUR', 'en')).toBe(sums('€ 4,099.20'))
    expect(formatMoney(12.5, 'EUR', 'en')).toBe(sums('€ 12.50'))
    expect(formatMoney(0.07, 'EUR', 'en')).toBe(sums('€ 0.07'))
  })

  it('English: a minus stands before the sign, the space stays ("-€ 5")', () => {
    expect(formatMoney(-5, 'EUR', 'en')).toBe(sums('-€ 5'))
    expect(formatMoney(-12.5, 'EUR', 'en')).toBe(sums('-€ 12.50'))
  })

  it('Italian: as Intl writes it-IT — the sign after, cents only when there are some', () => {
    expect(plain(formatMoney(560, 'EUR', 'it'))).toBe('560 €')
    expect(plain(formatMoney(4099.2, 'EUR', 'it'))).toBe('4099,20 €')
    expect(plain(formatMoney(18450.5, 'EUR', 'it'))).toBe('18.450,50 €')
    expect(plain(formatMoney(12.5, 'EUR', 'it'))).toBe('12,50 €')
  })

  it('a unit price keeps the places it asks for, a whole one none ("€ 0.0125", "€ 45")', () => {
    expect(formatMoney(0.0125, 'EUR', 'en', { maximumFractionDigits: 4 })).toBe(sums('€ 0.0125'))
    expect(formatMoney(12.5, 'EUR', 'en', { maximumFractionDigits: 4 })).toBe(sums('€ 12.50'))
    expect(formatMoney(45, 'EUR', 'en', { maximumFractionDigits: 4 })).toBe(sums('€ 45'))
  })

  it('a big figure may ask for no places at all ("€ 12,346")', () => {
    expect(formatMoney(12345.67, 'EUR', 'en', { maximumFractionDigits: 0 })).toBe(sums('€ 12,346'))
  })

  it('a cent lost to rounding is no cent: 559.999 → "€ 560"', () => {
    expect(formatMoney(559.999, 'EUR', 'en')).toBe(sums('€ 560'))
  })

  it('another currency keeps its own sign and places (a code keeps Intl’s own space)', () => {
    expect(formatMoney(560, 'GBP', 'en')).toBe(sums('£ 560'))
    expect(plain(formatMoney(560, 'CHF', 'en'))).toBe('CHF 560')
    expect(currencyPlaces('EUR')).toBe(2)
    expect(currencyPlaces('JPY')).toBe(0)
    expect(formatMoney(1500.4, 'JPY', 'en')).toMatch(/¥\s1,500$/)
    expect(formatLegalMoney(1500, 'JPY', 'en')).toMatch(/¥\s1,500$/)
  })
})

describe('owr-b-10 formatLegalMoney — the LAW: a legal document keeps the cents', () => {
  it('English: always both places, the design’s space after €', () => {
    expect(formatLegalMoney(560, 'EUR', 'en')).toBe(sums('€ 560.00'))
    expect(formatLegalMoney(4099.2, 'EUR', 'en')).toBe(sums('€ 4,099.20'))
    expect(formatLegalMoney(-5, 'EUR', 'en')).toBe(sums('-€ 5.00'))
  })

  it('Italian: always both places', () => {
    expect(plain(formatLegalMoney(560, 'EUR', 'it'))).toBe('560,00 €')
    expect(plain(formatLegalMoney(18450, 'EUR', 'it'))).toBe('18.450,00 €')
  })

  it('a legal unit price never shows fewer than the cents ("€ 45.00", "€ 0.0125")', () => {
    expect(formatLegalMoney(45, 'EUR', 'en', { maximumFractionDigits: 4 })).toBe(sums('€ 45.00'))
    expect(formatLegalMoney(0.0125, 'EUR', 'en', { maximumFractionDigits: 4 })).toBe(sums('€ 0.0125'))
    expect(formatLegalMoney(45, 'EUR', 'en', { maximumFractionDigits: 0 })).toBe(sums('€ 45.00'))
  })
})

describe('owr-b-10 formatNumber — money goes through the ONE rule', () => {
  it('`style: currency` writes as formatMoney, whatever fraction the caller asked as a minimum', () => {
    expect(formatNumber(560, 'en', { style: 'currency', currency: 'EUR' })).toBe(sums('€ 560'))
    expect(formatNumber(560, 'en', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe(sums('€ 560'))
    expect(formatNumber(4099.2, 'en', { style: 'currency', currency: 'EUR' })).toBe(sums('€ 4,099.20'))
    expect(plain(formatNumber(560, 'it', { style: 'currency', currency: 'EUR' }))).toBe('560 €')
    expect(formatNumber(0.0125, 'en', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 })).toBe(sums('€ 0.0125'))
  })

  it('a plain number is untouched', () => {
    expect(formatNumber(12345.5, 'en')).toBe('12,345.5')
    expect(formatNumber(1234.5, 'it')).toBe('1234,5')
  })
})

describe('owr-b-10 — the legal callers keep the cents; the rest follows eur()', () => {
  it('Finance (invoices, credit notes, payments, payables), receivables, the portal’s documents, payroll: `€ 560.00`', () => {
    expect(financeMoney(56_000, 'EUR', 'en')).toBe(sums('€ 560.00'))
    expect(financeUnitPrice('45', 'EUR', 'en')).toBe(sums('€ 45.00'))
    expect(receivablesMoney(56_000, 'EUR', 'en')).toBe(sums('€ 560.00'))
    expect(documentsMoney('en')(56_000, 'EUR')).toBe(sums('€ 560.00'))
    expect(plain(documentsMoney('it')(56_000, 'EUR'))).toBe('560,00 €')
    expect(payrollMoney(41_200, 'EUR', 'en')).toBe(sums('€ 412.00'))
    expect(legalMoney(56_000, 'EUR', 'en')).toBe(sums('€ 560.00'))
  })

  it('an order’s money in the office follows the design (`€ 560`); its invoices keep the cents', () => {
    expect(quoteMoney(56_000, 'EUR', 'en')).toBe(sums('€ 560'))
    expect(quoteMoney(409_920, 'EUR', 'en')).toBe(sums('€ 4,099.20'))
    expect(legalMoney(409_920, 'EUR', 'en')).toBe(sums('€ 4,099.20'))
    expect(legalMoney(null, 'EUR', 'en')).toBe('—')
  })
})
