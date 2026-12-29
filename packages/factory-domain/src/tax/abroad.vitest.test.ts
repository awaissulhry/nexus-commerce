import { describe, expect, it } from 'vitest'
import { abroadReasonWords, countryStops, crossesItaly, decideAbroad, goodsStartProblem, importVatIn, taxIsCounted, isAbroadCompany, saleAbroad, taxNumberName } from './abroad'
import { TaxRuleError } from './rules'
import { decideVatTreatment, treatmentKey, type CustomerTaxProfile, type VatTreatment } from './vat-treatment'
import { computeInvoiceTotals, storedVatOf, treatmentOf } from '../invoicing/invoices'

/**
 * How a line is taxed, by where the seller is and where the goods go. A sale from Italy keeps the Italian rules, whatever is said of
 * abroad here; a sale from another country has its own two answers: the goods leave the country (0, with the words of the export), or they
 * stay (the rate the company typed once).
 */
const italian = (profile: CustomerTaxProfile): VatTreatment => decideVatTreatment({ customer: profile, supply: 'GOODS', rate: 22, goodsLeaveEu: true }).treatment
const from = (seller: { country: string; homeTaxRatePct?: string | null }, buyer: { country: string; business?: boolean; goodsTo?: string }): VatTreatment =>
  italian({ taxMode: 'EXTRA_EU', abroad: saleAbroad({ country: seller.country, homeTaxRatePct: seller.homeTaxRatePct ?? null }, { country: buyer.country, business: buyer.business ?? true }, buyer.goodsTo) })

const RULES: readonly { readonly road: string; readonly get: () => VatTreatment; readonly is: Partial<VatTreatment> & { readonly stored: readonly [string, string | null] } }[] = [
  { road: 'IT -> IT', get: () => italian({ taxMode: 'IT_B2B' }), is: { kind: 'TAXABLE', rate: 22, stored: ['22.00', null] } },
  { road: 'IT -> PK', get: () => italian({ taxMode: 'EXTRA_EU', extraEuBusiness: true }), is: { kind: 'NON_TAXABLE', natura: 'N3.1', stored: ['0.00', 'N3.1'] } },
  { road: 'IT -> DE, with a VIES proof', get: () => italian({ taxMode: 'EU_B2B', viesValid: true }), is: { kind: 'NON_TAXABLE', natura: 'N3.2', stored: ['0.00', 'N3.2'] } },
  { road: 'IT -> DE, without one', get: () => italian({ taxMode: 'EU_B2B', viesValid: false }), is: { kind: 'TAXABLE', rate: 22, stored: ['22.00', null] } },
  { road: 'PK -> IT', get: () => from({ country: 'PK' }, { country: 'IT' }), is: { kind: 'ABROAD', rate: '0.00', reason: 'Export of goods: 0 % tax', stored: ['0.00', null] } },
  { road: 'PK -> PK', get: () => from({ country: 'PK', homeTaxRatePct: '18' }, { country: 'PK' }), is: { kind: 'ABROAD', rate: '18.00', reason: 'Sales tax', stored: ['18.00', null] } },
  { road: 'PK -> PK, a home rate of 0', get: () => from({ country: 'PK', homeTaxRatePct: '0.00' }, { country: 'PK' }), is: { kind: 'ABROAD', rate: '0.00', reason: 'Sales tax', stored: ['0.00', null] } },
  { road: 'PK -> IT, handed over in Pakistan', get: () => from({ country: 'PK', homeTaxRatePct: '18' }, { country: 'IT', goodsTo: 'PK' }), is: { kind: 'ABROAD', rate: '18.00', stored: ['18.00', null] } },
  { road: 'DE -> IT, a business', get: () => from({ country: 'DE' }, { country: 'IT' }), is: { kind: 'ABROAD', rate: '0.00', reason: 'Supply to a business in another EU country: the customer accounts for the VAT', stored: ['0.00', null] } },
  { road: 'DE -> IT, a consumer', get: () => from({ country: 'DE', homeTaxRatePct: '19' }, { country: 'IT', business: false }), is: { kind: 'ABROAD', rate: '19.00', reason: 'VAT', stored: ['19.00', null] } },
]

describe('the tax of a line, by its road', () => {
  it.each(RULES)('$road', ({ get, is }) => {
    const { stored, ...expected } = is
    const treatment = get()
    expect(treatment).toMatchObject(expected)
    const kept = storedVatOf(treatment)
    expect([kept.vatRatePct, kept.vatNature]).toEqual(stored)
    // What a line keeps is read back as the same tax.
    expect(treatmentKey(treatmentOf(kept)!)).toBe(treatmentKey(treatment))
  })

  it('asks for the home rate where it is missing, and never makes one up', () => {
    const ask = () => from({ country: 'PK' }, { country: 'PK' })
    expect(ask).toThrow(TaxRuleError)
    try {
      ask()
    } catch (error) {
      expect(error).toMatchObject({ code: 'HOME_TAX_RATE_MISSING', path: 'company/homeTaxRatePct' })
      expect((error as Error).message).toContain('Pakistan')
    }
  })

  it('adds up in the totals, with no stamp duty', () => {
    const line = (vat: VatTreatment) => ({ kind: 'GOODS' as const, description: 'Seed suit', quantity: '2', unitPrice: '1750', vat })
    expect(computeInvoiceTotals([line(from({ country: 'PK' }, { country: 'IT' }))], 'NET', 'EUR')).toMatchObject({
      netTotal: 350000, vatTotal: 0, grossTotal: 350000, stampDutyAmount: null,
      vatSummary: [{ rate: '0.00', nature: null, legalRef: 'Export of goods: 0 % tax', taxable: 350000, vat: 0 }],
    })
    expect(computeInvoiceTotals([line(from({ country: 'PK', homeTaxRatePct: '18' }, { country: 'PK' }))], 'NET', 'PKR')).toMatchObject({ netTotal: 350000, vatTotal: 63000, grossTotal: 413000 })
  })
})

describe('the words of a company outside Italy', () => {
  it('knows it by its address, else by its country', () => {
    expect([isAbroadCompany({ country: 'IT', address: { country: 'PK' } }), isAbroadCompany({ country: 'PK', address: null }), isAbroadCompany({ country: 'IT', address: null }), isAbroadCompany({ country: '', address: { country: ' it ' } })]).toEqual([true, true, false, false])
  })
  it('says why there is no tax in the language of the paper; a person’s own words stay', () => {
    expect(abroadReasonWords('Export of goods: 0 % tax', 'it')).toBe('Esportazione di merci: imposta 0 %')
    expect(abroadReasonWords('Export of goods: 0 % tax', 'en')).toBe('Export of goods: 0 % tax')
    expect(abroadReasonWords('A made-up reason', 'it')).toBe('A made-up reason')
  })
  it('names a tax number as its country does', () => {
    expect([taxNumberName('PK', 'fiscalCode', '1234567-8', 'en'), taxNumberName('PK', 'vatNumber', '3277876112345', 'en'), taxNumberName('PK', 'vatNumber', '1234567-8', 'en')]).toEqual(['NTN', 'STRN', 'NTN'])
    expect([taxNumberName('TR', 'vatNumber', '1', 'en'), taxNumberName('TR', 'fiscalCode', '1', 'it'), taxNumberName('DE', 'vatNumber', 'DE1', 'en'), taxNumberName('IT', 'vatNumber', 'IT1', 'en')]).toEqual(['Tax number', 'Codice fiscale estero', 'VAT number', 'VAT number'])
  })
})

describe('where the goods start', () => {
  it('is the company\'s country, or a stop in words for the adviser, both ways', () => {
    expect(goodsStartProblem('PK', 'pk')).toBeNull()
    expect(goodsStartProblem('IT', 'IT')).toBeNull()
    expect(goodsStartProblem('IT', null)).toBeNull()
    expect(goodsStartProblem('PK', 'IT')).toMatchObject({ path: 'shipment/site', words: { it: expect.stringContaining('Pakistan') }, message: expect.stringContaining('the goods leave from Italy, the company stands in Pakistan') })
    expect(goodsStartProblem('IT', 'PK')?.message).toContain('the goods leave from Pakistan, the company stands in Italy')
  })
})

describe('an export into the EU', () => {
  it('says for the office where the customer pays import VAT, and nothing for another sale', () => {
    const { reason } = decideAbroad(saleAbroad({ country: 'PK', homeTaxRatePct: null }, { country: 'IT', business: true }))
    expect(importVatIn([reason], 'IT')).toBe('IT')
    expect(importVatIn([reason], 'US')).toBeNull()
    expect(importVatIn(['Sales tax', null], 'IT')).toBeNull()
  })
})

describe('what an order and a quote count', () => {
  const sale = (goodsTo: string, homeTaxRatePct: string | null) => saleAbroad({ country: 'PK', homeTaxRatePct }, { country: goodsTo, business: true })
  it('counts a sale at home once its rate is typed; the rest comes with the invoice', () => {
    expect(taxIsCounted(sale('PK', '18'))).toBe(true)
    expect(taxIsCounted(sale('PK', null))).toBe(false)
    expect(taxIsCounted(sale('IT', '18'))).toBe(false)
  })
})

describe('the name of each number', () => {
  it('follows the field it stood in: a person is not a business', () => {
    expect(taxNumberName('IT', 'fiscalCode', 'RSSMRA80A01H501U', 'en')).toBe('Tax code')
    expect(taxNumberName('IT', 'fiscalCode', 'RSSMRA80A01H501U', 'it')).toBe('Codice fiscale')
    expect(taxNumberName('IT', 'vatNumber', 'IT12345670017', 'en')).toBe('VAT number')
    expect(taxNumberName('PK', 'fiscalCode', '35202-1234567-1', 'en')).toBe('CNIC')
    expect(taxNumberName('PK', 'fiscalCode', '1234567-8', 'en')).toBe('NTN')
    expect(taxNumberName('PK', 'vatNumber', '3277876112345', 'en')).toBe('STRN')
  })
})

describe('a company that changes its country', () => {
  const none = { regimeFiscale: null, vatNumber: null, issuedInvoices: 0, taxOfficeLinks: 0 }
  it('crosses the border of Italy only by its own country, never by an empty address', () => {
    expect(crossesItaly({ country: 'IT', address: { country: 'IT' } }, { country: 'IT', address: { country: 'PK' } })).toBe('OUT')
    expect(crossesItaly({ country: 'PK', address: null }, { country: 'PK', address: { country: 'IT' } })).toBe('IN')
    expect(crossesItaly({ country: 'IT', address: { country: 'IT' } }, { country: 'IT', address: null })).toBeNull()
    expect(crossesItaly({ country: 'PK', address: null }, { country: 'PK', address: { country: 'IN' } })).toBeNull()
  })
  it('stays where it is with a history, and leaves Italy without anything Italian', () => {
    expect(countryStops('OUT', none)).toEqual([])
    expect(countryStops('OUT', { ...none, issuedInvoices: 1, regimeFiscale: 'RF01' })).toEqual(['INVOICES'])
    expect(countryStops('IN', { ...none, issuedInvoices: 1 })).toEqual(['INVOICES'])
    expect(countryStops('OUT', { ...none, taxOfficeLinks: 1, regimeFiscale: 'RF01', vatNumber: 'IT 12345670017' })).toEqual(['TAX_OFFICE', 'REGIME', 'VAT_NUMBER'])
    expect(countryStops('OUT', { ...none, vatNumber: '1234567890123' })).toEqual([])
    // Eleven digits with the right check digit are an Italian number without its IT, in either field.
    expect(countryStops('OUT', { ...none, vatNumber: '12345670017' })).toEqual(['VAT_NUMBER'])
    expect(countryStops('OUT', { ...none, fiscalCode: '12345670017' })).toEqual(['VAT_NUMBER'])
    expect(countryStops('OUT', { ...none, vatNumber: 'HR12345670017', fiscalCode: '12345670018' })).toEqual([])
  })
})
