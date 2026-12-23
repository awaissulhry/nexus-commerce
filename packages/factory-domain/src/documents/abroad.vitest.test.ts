import { describe, expect, it } from 'vitest'
import { chooseAbroad } from '../invoicing/from-shipment/deadlines'
import { draftGoodsLines, type OrderLinePrice } from '../invoicing/from-shipment/shipped'
import { billToOf, companyAsIssued, fatturaPaInputOf, invoiceCopyOf, isAbroadSeller, sellerOf, type AbroadSeller, type CompanySellerFacts, type IssuedInvoice } from '../invoicing/document'
import { computeInvoiceTotals, storedVatOf } from '../invoicing/invoices'
import { saleAbroad } from '../tax/abroad'
import { Dec } from '../tax/decimal'
import { decideVatTreatment } from '../tax/vat-treatment'
import { composeDocument } from './compose'
import type { CompanyLegal, DocumentLanguage, PaperBank } from './model'

/** The invoice of a made-up company in Pakistan, from its goods to its paper: nothing Italian is on it, in either language. */
const company: CompanySellerFacts = {
  legalName: 'Seed Proof Leathers', vatNumber: null, fiscalCode: '1234567-8', regimeFiscale: null, reaOffice: null, reaNumber: null, shareCapital: null, soleShareholder: false, inLiquidation: false,
  address: { line1: 'Plot 0, Made-up Road', line2: null, postalCode: '', city: 'Sialkot', province: null, country: 'PK' },
}
const customer = { legalName: 'Seed Falcon Racing', identity: { country: 'IT', taxMode: 'IT_B2B' as const, vatNumber: 'IT12345670009', fiscalCode: null, sdiRecipientCode: 'ABC1234', pec: 'seed@pec.example' }, address: { line1: 'Via Finta 1', line2: null, postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' }, abroad: { business: true } }
const legal: CompanyLegal = { legalName: company.legalName, address: company.address, vatNumber: null, fiscalCode: company.fiscalCode, reaOffice: null, reaNumber: null, shareCapital: null, currency: 'EUR' }

const price = (id: string, description: string, over: Partial<OrderLinePrice> = {}): OrderLinePrice => ({ salesOrderLineId: id, orderId: 'o1', orderNumber: 'SO-1', description, itemCode: `SEED-${id}`, unitPrice: '1750.000000', sizePrices: {}, vatRatePct: '22.00', ...over })
const goods = (goodsTo = 'IT') => draftGoodsLines(
  [{ ddtId: 'd1', ddtNumber: '1/2026', ddtDate: '2026-12-20', salesOrderLineId: 'a', size: '52', quantity: new Dec(1) }, { ddtId: 'd1', ddtNumber: '1/2026', ddtDate: '2026-12-20', salesOrderLineId: 'b', size: '48', quantity: new Dec(3) }],
  new Map([['a', price('a', 'Race suit red', { madeToMeasure: true })], ['b', price('b', 'Team jacket black')]]),
  () => decideVatTreatment({ customer: { taxMode: 'IT_B2B', abroad: saleAbroad({ country: 'PK', homeTaxRatePct: '18' }, { country: 'IT', business: true }, goodsTo) }, supply: 'GOODS', rate: 22 }).treatment,
  true,
)

function paper(language: DocumentLanguage, bank: PaperBank | null, goodsTo?: string) {
  const { lines } = goods(goodsTo)
  const totals = computeInvoiceTotals(lines.map((line) => line.core), 'NET', 'EUR')
  const issued: IssuedInvoice = {
    id: '00000000-0000-4000-8000-000000000001', docType: 'TD01', number: 'INV-2026-0001', issueDate: '2026-12-22', currency: 'EUR', priceBasis: 'NET',
    seller: sellerOf(company).seller!, billTo: billToOf(customer).billTo!,
    lines: lines.map((line, index) => ({
      seq: index + 1, kind: line.core.kind, description: line.core.description, itemCode: line.core.itemCode ?? null, quantity: line.core.quantity, uom: line.core.uom ?? null, unitPrice: line.core.unitPrice, discountPct: null,
      ...storedVatOf(line.core.vat), netAmount: totals.lines[index]!.netAmount, grossAmount: null, paper: { size: line.size, madeToMeasure: line.salesOrderLineId === 'a', sizeApart: true },
    })),
    netTotal: totals.netTotal, vatTotal: totals.vatTotal, grossTotal: totals.grossTotal, vatSummary: totals.vatSummary, stampDutyAmount: null, causale: null, purchaseOrders: [], ddts: [{ number: '1/2026', date: '2026-12-20' }], bank,
  }
  return { issued, composed: composeDocument({ ...invoiceCopyOf(issued, language), company: legal, sample: false }) }
}
const IBAN: PaperBank = { accountHolder: 'Seed Proof Leathers', iban: 'PK36SCBL0000001123456702', bic: 'SCBLPKKX', bankName: 'Seed Bank' }

describe('the invoice of a company outside Italy', () => {
  it('says everything in English: sizes, units, the export, the names of the numbers, the country of the customer', () => {
    const { composed } = paper('en', IBAN)
    expect(composed.title).toBe('Invoice')
    expect(composed.table.rows.map((row) => [row[1], row[3], row[6]])).toEqual([['Race suit red, made to measure', 'piece', '0%'], ['Team jacket black, size 48', 'pieces', '0%']])
    expect(composed.table.rows[0]![0]).toBe('SEED-a')
    expect(composed.blocks[0]!.lines).toEqual(['Seed Falcon Racing', 'Via Finta 1, 20121 Milano (MI), Italy', 'VAT number IT12345670009'])
    expect(composed.totals.map((row) => row.label)).toEqual(['Net amount', 'Tax 0%', 'Document total'])
    expect(composed.vatReasons).toEqual(['Export of goods: 0 % tax'])
    expect(composed.facts).toContainEqual({ label: 'Delivery note', value: '1/2026 of 20 Dec 2026' })
    expect(composed.pay!.lines).toEqual(['Seed Bank · PK36 SCBL 0000 0011 2345 6702', 'Account holder: Seed Proof Leathers · SWIFT / BIC: SCBLPKKX', expect.stringContaining('INV-2026-0001')])
    expect(JSON.stringify(composed)).not.toMatch(/taglia|PZ|SdI|IVA|TD01|DPR|N3|regime|codice|ABC1234|pec/i)
  })

  it('follows the language of the paper, without the Italian law', () => {
    const { composed } = paper('it', IBAN)
    expect(composed.table.rows.map((row) => [row[1], row[3]])).toEqual([['Race suit red, su misura', 'pezzo'], ['Team jacket black, taglia 48', 'pezzi']])
    expect(composed.vatReasons).toEqual(['Esportazione di merci: imposta 0 %'])
    expect(composed.blocks[0]!.lines[1]).toBe('Via Finta 1, 20121 Milano (MI), Italia')
    expect(JSON.stringify(composed)).not.toMatch(/PZ|SdI|TD01|DPR|N3|cortesia|DDT/)
  })

  it('names the tax and its rate for a sale at home, and an account without an IBAN', () => {
    const { composed } = paper('en', { iban: null, accountNumber: '0011223344', accountHolder: 'Seed Proof Leathers', bic: null, bankName: 'Seed Bank' }, 'PK')
    expect(composed.totals.map((row) => row.label)).toEqual(['Net amount', 'Sales tax 18%', 'Document total'])
    expect(composed.vatReasons).toBeUndefined()
    expect(composed.pay!.lines[0]).toBe('Seed Bank · Account number 0011223344')
  })

  it('says what was paid before with its day, takes it off, and names what this invoice cannot take', () => {
    const { issued } = paper('en', IBAN)
    const paidBefore = [{ day: '2026-12-01', amountMinor: 200_000, takenOff: true }, { day: '2026-12-02', amountMinor: 900_000, takenOff: false }]
    const said = (language: DocumentLanguage) => composeDocument({ ...invoiceCopyOf({ ...issued, paidBefore }, language), company: legal, sample: false }).totals.slice(-4).map((row) => [row.label, row.value])
    expect(said('en')).toEqual([['Document total', '€7,000.00'], ['Deposit paid · 1 Dec 2026', '-€2,000.00'], ['Deposit paid, kept for your next invoice · 2 Dec 2026', '€9,000.00'], ['Still to pay', '€5,000.00']])
    expect(said('it').map(([label]) => label)).toEqual(['Totale documento', expect.stringContaining('Acconto pagato · '), expect.stringContaining('Acconto pagato, tenuto per la prossima fattura · '), 'Resta da pagare'])
    const document = invoiceCopyOf({ ...issued, paidBefore }, 'en')
    expect(() => composeDocument({ ...document, totals: { ...document.totals!, dueMinor: 1 }, company: legal, sample: false })).toThrow()
  })

  it('takes what was paid before off the parts of the payment, the first one first', () => {
    const { issued } = paper('en', IBAN)
    const terms = (first: number) => ({ condition: 'TP01' as const, installments: [{ method: 'MP05', amount: first, dueDate: '2027-01-31' }, { method: 'MP05', amount: 700_000 - first, dueDate: '2027-02-28' }] })
    const asked = (first: number) => {
      const document = invoiceCopyOf({ ...issued, paymentTerms: terms(first), paidBefore: [{ day: '2026-12-01', amountMinor: 200_000, takenOff: true }, { day: '2026-12-02', amountMinor: 99, takenOff: false }] }, 'en')
      return [document.payment!.instalments!.map((part) => part.amountMinor), document.invoice!.dueDate, document.totals!.dueMinor]
    }
    expect(asked(350_000)).toEqual([[150_000, 350_000], '2027-01-31', 500_000])
    expect(asked(150_000)).toEqual([[500_000], '2027-02-28', 500_000])
    expect(invoiceCopyOf({ ...issued, paymentTerms: terms(350_000) }, 'en').payment!.instalments!.map((part) => part.amountMinor)).toEqual([350_000, 350_000])
  })

  it('has no e-invoice, and its paper keeps the seller of that day', () => {
    const { issued } = paper('en', IBAN)
    expect(isAbroadSeller(issued.seller)).toBe(true)
    expect(() => fatturaPaInputOf(issued)).toThrow('has no e-invoice')
    expect(companyAsIssued({ ...legal, fiscalCode: '9999999-9', address: { ...legal.address!, city: 'Lahore' } }, issued.seller, true)).toMatchObject({ fiscalCode: '1234567-8', address: { city: 'Sialkot', country: 'PK' } })
  })

  it('names each missing thing by its field', () => {
    expect(sellerOf({ ...company, fiscalCode: null, address: null, country: 'PK' }).issues.map((issue) => issue.path)).toEqual(['company/taxNumber', 'company/address'])
    // A small shop may have no tax number: a person says so at the invoice. A person needs none.
    for (const identity of [null, { ...customer.identity, vatNumber: null }]) expect(billToOf({ ...customer, identity })).toMatchObject({ billTo: { kind: 'PLAIN', taxNumber: null }, issues: [], noNumber: true })
    expect(billToOf(customer).noNumber).toBeUndefined()
    expect(billToOf({ ...customer, identity: null, abroad: { business: false } }).noNumber).toBeUndefined()
    expect(billToOf({ ...customer, identity: null, abroad: { business: false } }).billTo).toMatchObject({ kind: 'PLAIN', taxNumber: null })
    expect((sellerOf(company).seller as AbroadSeller).kind).toBe('ABROAD')
  })

  it('has one kind of invoice and no Italian last day', () => {
    expect(chooseAbroad([{}, {}])).toMatchObject({ docType: 'TD01', deadline: null, allowed: ['TD01'], problems: [] })
    expect(chooseAbroad([{}], 'TD24')).toMatchObject({ docType: null, problems: [{ path: 'body/docType' }] })
  })
})
