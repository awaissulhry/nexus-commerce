import { describe, expect, it } from 'vitest'
import { composeDocument } from '../documents/compose'
import type { CompanyLegal } from '../documents/model'
import { taxable } from '../tax/vat-treatment'
import { depositInvoiceDraft } from './deposit'
import { invoiceCopyOf, sellerOf, type BillTo, type IssuedInvoice } from './document'
import { computeInvoiceTotals, storedVatOf } from './invoices'
import { ownWordsIn } from './own-words'

/** The invoice of a deposit as a customer in Germany reads it: English words, a price that fits its amount, no reserved area in Italy. */
const company = { legalName: 'Seed Company A S.r.l.', vatNumber: 'IT12345670017', fiscalCode: '12345670017', regimeFiscale: 'RF01', reaOffice: 'MI', reaNumber: '1234567', shareCapital: null, soleShareholder: false, inLiquidation: false, address: { line1: 'Via Finta 1', line2: null, postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' } }
const legal: CompanyLegal = { ...company, currency: 'EUR' }
const draft = depositInvoiceDraft({ amount: 27_000, currency: 'EUR', treatment: taxable(22), paidOn: '2026-12-20', depositPct: '50.0000', order: { date: '2026-12-01', customerRef: null, customerSeq: 2 } })
const german: BillTo = { kind: 'FOREIGN', country: 'DE', taxId: '000000005', name: 'Seed Moto Club', address: { street: 'Seedweg 1', postcode: '10115', city: 'Berlin', country: 'DE' } }
const italian = { kind: 'IT_BUSINESS', vatNumber: '12345670009', name: 'Seed Racing S.r.l.', address: { street: 'Via Finta 2', postcode: '20121', city: 'Milano', province: 'MI', country: 'IT' } } as BillTo

function paper(billTo: BillTo, language: 'en' | 'it') {
  const totals = computeInvoiceTotals(draft.lines, draft.priceBasis, 'EUR')
  const issued: IssuedInvoice = {
    id: '00000000-0000-4000-8000-000000000001', docType: 'TD02', number: 'FT-2026-0009', issueDate: '2026-12-20', currency: 'EUR', priceBasis: draft.priceBasis, seller: sellerOf(company).seller!, billTo,
    lines: draft.lines.map((line, index) => ({ seq: 1, kind: line.kind, description: line.description, itemCode: null, quantity: line.quantity, uom: 'PZ', unitPrice: line.unitPrice, discountPct: null, ...storedVatOf(line.vat), netAmount: totals.lines[index]!.netAmount, grossAmount: totals.lines[index]!.grossAmount ?? null })),
    netTotal: totals.netTotal, vatTotal: totals.vatTotal, grossTotal: totals.grossTotal, vatSummary: totals.vatSummary, stampDutyAmount: null, causale: draft.causale, purchaseOrders: [], ddts: [],
  }
  const document = invoiceCopyOf(issued, language)
  return { document, text: JSON.stringify(composeDocument({ ...document, company: legal, sample: false })) }
}

describe('the invoice of a deposit on paper', () => {
  it('names the price without VAT, as it names the amount', () => {
    expect(paper(german, 'en').document.lines[0]).toMatchObject({ unitPrice: '221.31', amountMinor: 22_131 })
  })

  it('is English in English, and Italian as the e-invoice in Italian', () => {
    const { document, text } = paper(german, 'en')
    expect(document.lines[0]!.description).toBe('Deposit 50% on your order 2 of 1 Dec 2026')
    expect(document.notes).toBe('Deposit invoice: payment received on 20 Dec 2026 (art. 6 c.4 DPR 633/1972)')
    expect(text).not.toMatch(/Acconto|vostro|ricevuto/)
    expect(paper(italian, 'it').document).toMatchObject({ lines: [{ description: 'Acconto 50% sul vostro ordine n. 2 del 01/12/2026' }], notes: draft.causale })
  })

  it('sends only a customer in Italy to their reserved area', () => {
    expect(paper(german, 'en').text).not.toMatch(/reserved area|Agenzia/)
    expect(paper(german, 'en').text).toContain('Courtesy copy with no fiscal value')
    expect(paper(italian, 'it').text).toContain("area riservata del sito dell'Agenzia delle Entrate")
  })
})

describe('the other sentences of the app', () => {
  it('are said in English; what a person typed stays', () => {
    expect(ownWordsIn('Acconto su offerta accettata', 'en')).toBe('Deposit on your accepted quotation')
    expect(ownWordsIn('Acconto 30% sul vostro ordine PO-123 del 01/10/2026', 'en')).toBe('Deposit 30% on your order PO-123 of 1 Oct 2026')
    expect(ownWordsIn('Fattura differita (art. 21 c.4 lett. a DPR 633/1972)', 'en')).toBe('Deferred invoice (art. 21 c.4 lett. a DPR 633/1972)')
    expect(ownWordsIn('Spese di trasporto DDT n. 144/2026 del 24/11/2026', 'en')).toBe('Freight, transport document 144/2026 of 24 Nov 2026')
    expect(ownWordsIn('Fattura immediata: merce spedita senza DDT (spedizione SH-1) Totale in euro', 'en')).toBe('Immediate invoice: goods sent without a transport document (shipment SH-1) Totale in euro')
    expect(ownWordsIn('Riparazione tuta', 'en')).toBe('Riparazione tuta')
  })
})
