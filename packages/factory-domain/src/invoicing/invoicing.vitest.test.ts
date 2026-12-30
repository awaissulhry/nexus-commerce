import { readFileSync } from 'node:fs'
import type { FatturaPaSeller } from './fatturapa/types'
import { depositInvoiceWaitMs } from './deposit'
import { describe, expect, it } from 'vitest'
import { validateXML } from 'xmllint-wasm'
import { legalProblems } from '../documents/legal'
import { nonTaxable, taxable, LEGAL_WORDING } from '../tax/vat-treatment'
import { issueProblems, issueStops, type IssueFacts } from './checks'
import { customerOrderCitation, depositFirstWords, depositInvoiceDecision, depositMoneyPlaces, stillToInvoiceOf, depositInvoiceDraft, depositTreatment, waitingDepositMoney } from './deposit'
import { billToOf, companyAsIssued, NO_TAX_DETAILS, fatturaPaInputOf, invoiceCopyOf, invoicePaymentOf, partsStillAsked, printedAddressOf, progressiveOf, sellerOf, type IssuedInvoice, type StoredLine } from './document'
import { buildFatturaPa } from './fatturapa/build'
import { computeInvoiceTotals, lineProblems, storedVatOf, totalsMatch, treatmentOf, type CoreLine } from './invoices'

// Every company, party, VAT number and address here is made up (the FatturaPA samples' fake numbers: office code 000).

const FIXTURES = new URL('./fatturapa/__fixtures__/', import.meta.url)
const DSIG = 'xmldsig-core-schema.xsd'
const schema = readFileSync(new URL('Schema_VFPR12_v1.2.3.xsd', FIXTURES), 'utf8')
  .replace(/^﻿/, '')
  .replace('schemaLocation="http://www.w3.org/TR/2002/REC-xmldsig-core-20020212/xmldsig-core-schema.xsd"', `schemaLocation="${DSIG}"`)
const xsdValid = async (xml: string) => {
  const result = await validateXML({ xml: [{ fileName: 'invoice.xml', contents: xml }], schema: [{ fileName: 'fatturapa.xsd', contents: schema }], preload: [{ fileName: DSIG, contents: readFileSync(new URL(DSIG, FIXTURES), 'utf8') }] })
  return result.errors.map((error) => error.rawMessage)
}

const IT22 = taxable(22)
const company = {
  legalName: 'Pelletteria Fittizia S.r.l.',
  vatNumber: 'IT12345670009',
  fiscalCode: '12345670009',
  regimeFiscale: 'RF01',
  reaOffice: 'MI',
  reaNumber: '0000001',
  shareCapital: '10000.00',
  soleShareholder: false,
  inLiquidation: false,
  address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' },
}
const itIdentity = { country: 'IT', taxMode: 'IT_B2B' as const, vatNumber: 'IT76543210009', fiscalCode: null, sdiRecipientCode: 'FAKE001', pec: null }
const address = { line1: 'Viale delle Prove 42', postalCode: '40121', city: 'Bologna', province: 'BO', country: 'IT' }

describe('the company on the paper of an issued invoice', () => {
  const printed = { ...company, tradeName: 'Fittizia', currency: 'EUR', pec: 'fittizia@pec.example.com', documentFooter: 'Made-up foot' }
  const { seller } = sellerOf(company)

  it('is what was kept, untouched, while its own seller says the same (as the database gives the seller back, its keys in another order)', () => {
    const stored = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(seller!).reverse()))) as NonNullable<typeof seller>
    expect(companyAsIssued(printed, stored, true)).toBe(printed)
    expect(companyAsIssued(printed, stored, false)).toBe(printed)
  })
  it('names the seat and the tax numbers of the e-invoice when a correction changed them, and keeps the rest', () => {
    const corrected = sellerOf({ ...company, legalName: 'Pelletteria Fittizia S.p.A.', shareCapital: null, soleShareholder: true, address: { line1: 'Via Nuova Finta 9', line2: 'Scala B', postalCode: '40121', city: 'Bologna', province: 'BO', country: 'IT' } }).seller!
    expect(companyAsIssued(printed, corrected, true)).toEqual({ ...printed, legalName: 'Pelletteria Fittizia S.p.A.', shareCapital: null, soleShareholder: true, address: { line1: 'Via Nuova Finta 9, Scala B', postalCode: '40121', city: 'Bologna', province: 'BO', country: 'IT' } })
  })
  it('keeps what a stored seller does not say: without a register entry of its own the paper is printed all the same', () => {
    const { rea: _rea, ...silent } = { ...(seller! as FatturaPaSeller), address: { ...seller!.address, street: 'Via dei Conciatori Finti', streetNumber: '7' } }
    const today = { ...printed, soleShareholder: true, fiscalCode: '98765432109' }
    const said = companyAsIssued(today, silent, false)
    expect(said).toEqual({ ...today, address: { ...company.address, line1: 'Via dei Conciatori Finti 7' } })
    expect(legalProblems(said)).toEqual([])
  })
  it('of its own day, takes a codice fiscale the seller leaves out for the Partita IVA; as it is now, only when the Partita IVA is another', () => {
    const wrong = { ...printed, fiscalCode: '98765432109' }
    expect(companyAsIssued(wrong, seller!, true).fiscalCode).toBe('12345670009')
    expect(companyAsIssued(wrong, seller!, false).fiscalCode).toBe('98765432109')
    expect(companyAsIssued({ ...wrong, vatNumber: 'IT90010000009' }, seller!, false)).toMatchObject({ vatNumber: 'IT12345670009', fiscalCode: '12345670009' })
  })
  it('prints the house number of the buyer too, when it stands apart from the street', () => {
    expect(printedAddressOf({ street: 'Viale delle Prove', streetNumber: '42', postcode: '40121', city: 'Bologna', province: 'BO', country: 'IT' })).toEqual(address)
  })
})

describe('the totals of a draft (one computation: computeVat, then minor units)', () => {
  it('NET: line amounts rounded to the cent, VAT per treatment, stamp duty only on non-taxable amounts', () => {
    const lines: CoreLine[] = [
      { kind: 'GOODS', description: 'Giacca', quantity: '3', unitPrice: '389.90', discountPct: '5', vat: IT22 },
      { kind: 'GOODS', description: 'Catalogo', quantity: '10', unitPrice: '4.15', vat: taxable(4) },
    ]
    const totals = computeInvoiceTotals(lines, 'NET', 'EUR')
    expect(totals.lines).toEqual([
      { netAmount: 111122, grossAmount: null },
      { netAmount: 4150, grossAmount: null },
    ])
    expect(totals.vatSummary).toEqual([
      { rate: '22.00', nature: null, legalRef: null, taxable: 111122, vat: 24447, rounding: 0 },
      { rate: '4.00', nature: null, legalRef: null, taxable: 4150, vat: 166, rounding: 0 },
    ])
    expect([totals.netTotal, totals.vatTotal, totals.grossTotal, totals.stampDutyAmount]).toEqual([115272, 24613, 139885, null])
  })

  it('GROSS (a deposit received): the transferred amount is the total; taxable + VAT split it to the cent', () => {
    const totals = computeInvoiceTotals([{ kind: 'GOODS', description: 'Acconto', quantity: '1', unitPrice: '1830.000000', vat: IT22 }], 'GROSS', 'EUR')
    expect(totals).toMatchObject({ netTotal: 150000, vatTotal: 33000, grossTotal: 183000, stampDutyAmount: null, lines: [{ netAmount: 150000, grossAmount: 183000 }] })
  })

  it('stamp duty (2.00) when the non-taxable amounts pass 77.47 euro, outside the exempt codes', () => {
    const totals = computeInvoiceTotals([{ kind: 'SERVICE', description: 'Consulenza', quantity: '1', unitPrice: '100', vat: nonTaxable('N2.2', 'Operazione non soggetta') }], 'NET', 'EUR')
    expect(totals.stampDutyAmount).toBe(200)
  })

  it('stored totals are compared exactly; a changed amount is caught', () => {
    const totals = computeInvoiceTotals([{ kind: 'GOODS', description: 'Giacca', quantity: '2', unitPrice: '250', vat: IT22 }], 'NET', 'EUR')
    const stored = { ...totals, lines: totals.lines, vatSummary: JSON.parse(JSON.stringify(totals.vatSummary)) as unknown }
    expect(totalsMatch(stored, totals)).toBe(true)
    expect(totalsMatch({ ...stored, netTotal: stored.netTotal + 1, grossTotal: stored.grossTotal + 1 }, totals)).toBe(false)
    expect(totalsMatch({ ...stored, vatSummary: [] }, totals)).toBe(false)
  })

  it('a line is refused with every problem, in plain words', () => {
    const problems = lineProblems({ kind: 'GOODS', description: ' ', quantity: '0', unitPrice: '-1', discountPct: '100', vat: IT22 }, 'body/lines/0')
    expect(problems.map((problem) => problem.path)).toEqual(['body/lines/0/description', 'body/lines/0/quantity', 'body/lines/0/unitPrice', 'body/lines/0/discountPct'])
  })

  it('a stored VAT reads back as its treatment (DPR 633/1972 art. 21 c.6: a zero rate carries its Natura and law)', () => {
    for (const treatment of [IT22, taxable(4), nonTaxable('N3.2', LEGAL_WORDING.INTRA_EU_SUPPLY)]) expect(treatmentOf(storedVatOf(treatment))).toEqual(treatment)
    expect(treatmentOf({ vatRatePct: '0.00', vatNature: null, vatLegalRef: null })).toBeNull()
    expect(treatmentOf({ vatRatePct: '21.00', vatNature: null, vatLegalRef: null })).toBeNull()
  })
})

describe('the parts of an invoice still asked', () => {
  it('what is paid comes off the first part first; a part it covers is not asked', () => {
    const parts = [{ amount: 42_000, dueDate: '2027-01-31' }, { amount: 42_000, dueDate: '2027-02-28' }]
    expect(partsStillAsked(parts, 0)).toEqual([{ dueDate: '2027-01-31', amountMinor: 42_000 }, { dueDate: '2027-02-28', amountMinor: 42_000 }])
    expect(partsStillAsked(parts, 42_000)).toEqual([{ dueDate: '2027-02-28', amountMinor: 42_000 }])
    expect(partsStillAsked(parts, 10_000)[0]).toEqual({ dueDate: '2027-01-31', amountMinor: 32_000 })
    expect(partsStillAsked(parts, 84_000)).toEqual([])
    expect(partsStillAsked([{ amount: 5 }], 0)).toEqual([])
  })
})

describe('the deposit invoice (DPR 633/1972 art. 6 c.4; Q12)', () => {
  const base = { fiscalDocument: 'TD02' as const, fiscalRule: 'DEPOSIT_INVOICE_IT', paidAmount: 183000, paidOn: '2026-11-02' }
  it('is due for a payment before the goods ship, for the amount paid', () => {
    expect(depositInvoiceDecision({ ...base, goodsLeftOn: null }).required).toBe(true)
    expect(depositInvoiceDecision({ ...base, goodsLeftOn: '2026-11-03' }).required).toBe(true)
  })
  it('is not due when the rule for the party issues none, when nothing was paid to it, or after the goods left', () => {
    expect(depositInvoiceDecision({ ...base, fiscalDocument: 'NONE', goodsLeftOn: null })).toMatchObject({ required: false })
    expect(depositInvoiceDecision({ ...base, paidAmount: 0, goodsLeftOn: null }).required).toBe(false)
    expect(depositInvoiceDecision({ ...base, goodsLeftOn: '2026-11-02' }).reason).toContain('02/11/2026')
  })
  it('is due when the goods left after the money was written, also on the same day', () => {
    expect(depositInvoiceDecision({ ...base, goodsLeftOn: '2026-11-02', writtenBeforeTheyLeft: true }).required).toBe(true)
    expect(depositInvoiceDecision({ ...base, goodsLeftOn: '2026-11-02', writtenBeforeTheyLeft: false }).required).toBe(false)
  })
  describe('the money of a deposit that waits for its own invoice', () => {
    const at = (time: string) => new Date(`2026-11-02T${time}:00.000Z`)
    const payment = (paymentId: string, amount: number, time: string, paidOn = '2026-11-02') => ({ paymentId, amount, writtenAt: at(time), paidOn })
    const facts = { fiscalDocument: 'TD02' as const, fiscalRule: 'DEPOSIT_INVOICE_IT', invoicedOnce: 0, goodsLeftAt: null }
    const amounts = (rows: ReturnType<typeof waitingDepositMoney>) => rows.map((row) => [row.paymentId, row.amount])
    it('each payment apart, oldest first; what was invoiced is taken from the oldest', () => {
      const payments = [payment('p2', 50000, '09:00'), payment('p1', 30000, '08:00')]
      expect(amounts(waitingDepositMoney({ ...facts, payments }))).toEqual([['p1', 30000], ['p2', 50000]])
      expect(amounts(waitingDepositMoney({ ...facts, payments, invoicedOnce: 30000 }))).toEqual([['p2', 50000]])
      expect(amounts(waitingDepositMoney({ ...facts, payments, invoicedOnce: 80000 }))).toEqual([])
    })
    it('goods that left in its minutes do not take its invoice away; goods that left before the money do', () => {
      const payments = [payment('before', 30000, '08:00'), payment('after', 50000, '11:00')]
      expect(amounts(waitingDepositMoney({ ...facts, payments, goodsLeftAt: { at: at('08:05'), on: '2026-11-02' } }))).toEqual([['before', 30000]])
    })
    it('nothing taken back waits, nor a deposit without an invoice of its own', () => {
      expect(waitingDepositMoney({ ...facts, payments: [payment('back', 0, '08:00')] })).toEqual([])
      expect(waitingDepositMoney({ ...facts, fiscalDocument: 'NONE', payments: [payment('p1', 30000, '08:00')] })).toEqual([])
    })
    it('goods invoiced without it: onto their invoice as far as it is open; its own invoice only for goods still to come', () => {
      const goes = (goods: { open: number[]; stillToInvoice: number }, more: object = {}) => depositMoneyPlaces({ ...facts, payments: [payment('p1', 30000, '08:00'), payment('p2', 30000, '09:00')], goods, ...more }).map((place) => [place.paymentId, place.goes, place.amount])
      expect(goes({ open: [102480], stillToInvoice: 0 })).toEqual([['p1', 'GOODS_INVOICE', 30000], ['p2', 'GOODS_INVOICE', 30000]])
      // The invoice takes a part of the second; nothing else is to be invoiced: the rest is more than they owe.
      expect(goes({ open: [40000], stillToInvoice: 0 })).toEqual([['p1', 'GOODS_INVOICE', 30000], ['p2', 'GOODS_INVOICE', 10000], ['p2', 'BY_HAND', 20000]])
      expect(goes({ open: [40000], stillToInvoice: 50000 })).toEqual([['p1', 'GOODS_INVOICE', 30000], ['p2', 'GOODS_INVOICE', 10000], ['p2', 'OWN_INVOICE', 20000]])
      expect(goes({ open: [], stillToInvoice: 50000 })).toEqual([['p1', 'OWN_INVOICE', 30000], ['p2', 'OWN_INVOICE', 20000], ['p2', 'BY_HAND', 10000]])
      expect(goes({ open: [0], stillToInvoice: 90000 }, { goodsLeftAt: { at: at('07:00'), on: '2026-11-02' } })).toEqual([['p1', 'LATER_GOODS_INVOICE', 30000], ['p2', 'LATER_GOODS_INVOICE', 30000]])
      // A part of a payment is on an invoice of the deposit: only the rest of it moves.
      expect(goes({ open: [102480], stillToInvoice: 0 }, { invoicedOnce: 10000 })).toEqual([['p1', 'GOODS_INVOICE', 20000], ['p2', 'GOODS_INVOICE', 30000]])
      const decision = (goods: { open: number[]; stillToInvoice: number } | null) => {
        const { required, amount } = depositInvoiceDecision({ fiscalDocument: 'TD02', fiscalRule: 'X', paidAmount: 30000, paidOn: '2026-11-02', goodsLeftOn: null, goods })
        return [required, amount]
      }
      expect([decision(null), decision({ open: [102480], stillToInvoice: 0 }), decision({ open: [0], stillToInvoice: 0 }), decision({ open: [100], stillToInvoice: 90000 })]).toEqual([[true, 30000], [false, 0], [false, 0], [true, 29900]])
    })
    it('what is still to invoice: by the pieces of each line, fees too, without what will never be made', () => {
      const order = { netAmount: 120000, grossAmount: 146400 }
      const line = (more: object) => ({ quantity: 10, closedShort: 0, feeCredited: false, netAmount: 100000, billed: 0, ...more })
      const fee = (more: object = {}) => line({ quantity: 1, netAmount: 20000, ...more })
      expect(stillToInvoiceOf(order, [line({}), fee()])).toBe(146400)
      expect(stillToInvoiceOf(order, [line({ billed: 4 }), fee()])).toBe(97600)
      // All of it, the fee too; three pieces never made; a fee given back.
      expect(stillToInvoiceOf(order, [line({ billed: 10 }), fee({ billed: 1 })])).toBe(0)
      expect(stillToInvoiceOf(order, [line({ billed: 7, closedShort: 3 }), fee({ feeCredited: true })])).toBe(0)
      // More pieces of one line do not pay for another; goods typed by hand count by their money.
      expect(stillToInvoiceOf(order, [line({ billed: 12 }), fee()])).toBe(24400)
      expect(stillToInvoiceOf(order, [line({ billed: 10 }), fee()], 20000)).toBe(0)
      expect(stillToInvoiceOf({ netAmount: 0, grossAmount: 0 }, [line({ netAmount: 0 })])).toBe(0)
    })
    it('the words say how long, in both languages', () => {
      expect(depositFirstWords('DEPOSIT_INVOICE_WAITS', { minutes: 6 }).en).toContain('in about 6 minutes')
      expect(depositFirstWords('DEPOSIT_INVOICE_WAITS').it).toContain('non è ancora fatta')
    })
  })
  it('takes the VAT of the goods from the tax profile: 22% in Italy, N3.2 to an EU business with VIES proof', () => {
    expect(depositTreatment({ taxMode: 'IT_B2B' })).toEqual({ treatment: IT22 })
    expect(depositTreatment({ taxMode: 'EU_B2B', viesValid: true })).toEqual({ treatment: nonTaxable('N3.2', LEGAL_WORDING.INTRA_EU_SUPPLY) })
    expect(depositTreatment({ taxMode: 'EU_B2B', viesValid: false })).toEqual({ treatment: IT22 })
  })

  // owr-s3-11 (lead decision, 2026-11-30): a new TD02 cites the customer's order — its PO first, else its own number — never the
  // office's series (SO-…), which the customer never reads in its portal.
  it("cites the customer's order reference: its PO, else its own number, never the office's series", () => {
    expect(customerOrderCitation({ customerRef: 'PO-MADE-UP-7', customerSeq: 12 })).toBe('vostro ordine PO-MADE-UP-7')
    expect(customerOrderCitation({ customerRef: '  ', customerSeq: 12 })).toBe('vostro ordine n. 12')
    expect(customerOrderCitation({ customerRef: null, customerSeq: null })).toBeNull()
    const line = (order: { customerRef: string | null; customerSeq: number | null }) =>
      depositInvoiceDraft({ amount: 183000, currency: 'EUR', treatment: IT22, paidOn: '2026-11-02', depositPct: '30.0000', order: { ...order, date: '2026-10-30' } }).lines[0]!.description
    expect(line({ customerRef: 'PO-MADE-UP-7', customerSeq: 12 })).toBe('Acconto 30% sul vostro ordine PO-MADE-UP-7 del 30/10/2026')
    expect(line({ customerRef: null, customerSeq: 12 })).toBe('Acconto 30% sul vostro ordine n. 12 del 30/10/2026')
    expect(line({ customerRef: null, customerSeq: null })).toBe('Acconto 30% sul vostro ordine del 30/10/2026')
    expect(line({ customerRef: 'PO-MADE-UP-7', customerSeq: 12 })).not.toMatch(/\bSO-\d/)
  })
})

const issued = (overrides: Partial<IssuedInvoice> = {}): IssuedInvoice => {
  // owr-s3-11: the order as the customer knows it (its own number 12; no PO), never the office's number.
  const draft = depositInvoiceDraft({ amount: 183000, currency: 'EUR', treatment: IT22, paidOn: '2026-11-02', depositPct: '30.0000', order: { customerRef: null, customerSeq: 12, date: '2026-10-30' } })
  const totals = computeInvoiceTotals(draft.lines, draft.priceBasis, 'EUR')
  const lines: StoredLine[] = draft.lines.map((line, index) => ({
    seq: index + 1,
    kind: line.kind,
    description: line.description,
    itemCode: null,
    quantity: '1.0000',
    uom: null,
    unitPrice: line.unitPrice,
    discountPct: null,
    ...storedVatOf(line.vat),
    netAmount: totals.lines[index]!.netAmount,
    grossAmount: totals.lines[index]!.grossAmount,
  }))
  return {
    id: '019a0000-0000-7000-8000-000000000001',
    docType: 'TD02',
    number: 'FT-2026-00004',
    issueDate: '2026-11-02',
    currency: 'EUR',
    priceBasis: 'GROSS',
    seller: sellerOf(company).seller!,
    billTo: billToOf({ legalName: 'Motoabbigliamento Immaginario S.p.A.', identity: itIdentity, address }).billTo!,
    lines,
    netTotal: totals.netTotal,
    vatTotal: totals.vatTotal,
    grossTotal: totals.grossTotal,
    vatSummary: totals.vatSummary,
    stampDutyAmount: totals.stampDutyAmount,
    causale: draft.causale,
    purchaseOrders: [],
    ddts: [],
    salesOrder: { number: '#7', date: '2026-10-30' },
    ...overrides,
  }
}

describe('the issued invoice as FatturaPA and as its courtesy copy (FIN-057, FIN-085)', () => {
  it('a TD02 from a deposit request is XSD-valid, VAT-inclusive, with its causale and a stable file name', async () => {
    const doc = buildFatturaPa(fatturaPaInputOf(issued()))
    expect(await xsdValid(doc.xml)).toEqual([])
    expect(doc.xml).toContain('<TipoDocumento>TD02</TipoDocumento>')
    expect(doc.xml).toContain('<ImportoTotaleDocumento>1830.00</ImportoTotaleDocumento>')
    expect(doc.xml).toContain('<Descrizione>Acconto 30% sul vostro ordine n. 12 del 30/10/2026</Descrizione>') // owr-s3-11
    expect(doc.xml).toContain('<CodiceDestinatario>FAKE001</CodiceDestinatario>')
    expect(doc.fileName).toBe(`IT12345670009_${progressiveOf('019a0000-0000-7000-8000-000000000001')}.xml`)
    expect(buildFatturaPa(fatturaPaInputOf(issued())).xml).toBe(doc.xml)
  })

  it('a TD24 that deducts the TD02 is XSD-valid (the core B-W1-51 reuses)', async () => {
    const deposit = issued()
    const goods = computeInvoiceTotals(
      [
        { kind: 'GOODS', description: 'Giacca moto in pelle, nero, 50', quantity: '10', unitPrice: '610', vat: IT22 },
        { kind: 'DEPOSIT_DEDUCTION', description: 'Storno acconto', quantity: '1', unitPrice: '-1500', vat: IT22, deduction: { netAmount: -150000, grossAmount: -183000 } },
      ],
      'NET',
      'EUR',
    )
    const doc = buildFatturaPa(
      fatturaPaInputOf(
        issued({
          id: '019a0000-0000-7000-8000-000000000002',
          docType: 'TD24',
          number: 'FT-2026-00009',
          issueDate: '2026-11-30',
          priceBasis: 'NET',
          causale: null,
          ddts: [{ number: 'DDT-144', date: '2026-11-20' }],
          lines: [
            { seq: 1, kind: 'GOODS', description: 'Giacca moto in pelle, nero, 50', itemCode: 'JKT-1-BLK-50', quantity: '10.0000', uom: 'PZ', unitPrice: '610.000000', discountPct: null, ...storedVatOf(IT22), netAmount: goods.lines[0]!.netAmount, grossAmount: null },
            { seq: 2, kind: 'DEPOSIT_DEDUCTION', description: 'Storno acconto', itemCode: null, quantity: '1.0000', uom: null, unitPrice: '-1500.000000', discountPct: null, ...storedVatOf(IT22), netAmount: -150000, grossAmount: -183000, deposit: { number: deposit.number, issueDate: deposit.issueDate } },
          ],
          netTotal: goods.netTotal,
          vatTotal: goods.vatTotal,
          grossTotal: goods.grossTotal,
          vatSummary: goods.vatSummary,
          stampDutyAmount: goods.stampDutyAmount,
        }),
      ),
    )
    expect(await xsdValid(doc.xml)).toEqual([])
    expect(doc.totals.total.toFixed(2)).toBe('5612.00')
  })

  it('the copy prints the buyer, the lines and the totals as issued', () => {
    const copy = invoiceCopyOf(issued(), 'it')
    // The order by the customer's own number, as on every other paper; their purchase order alone where they gave one. Neither: no word.
    expect(copy.references).toEqual([{ kind: 'CUSTOMER_ORDER', number: '#7', date: '2026-10-30' }])
    expect(invoiceCopyOf(issued({ purchaseOrders: [{ number: 'PO-1' }] }), 'it').references).toEqual([{ kind: 'CUSTOMER_ORDER', number: 'PO-1', date: null }])
    expect(invoiceCopyOf(issued({ salesOrder: null }), 'it').references).toEqual([])
    expect(copy).toMatchObject({ type: 'INVOICE_COPY', number: 'FT-2026-00004', invoice: { kind: 'TD02' }, party: { vatNumber: 'IT76543210009', sdiCode: 'FAKE001' }, totals: { netMinor: 150000, grossMinor: 183000 } })
  })

  it('the copy says how the invoice is paid: the account its own terms name; a credit note and a deposit already paid ask for nothing', () => {
    const own = { accountHolder: 'Pelletteria Fittizia S.r.l.', iban: 'IT00X0000000000000000000000', bic: null, bankName: 'Banca Finta' }
    const terms = { condition: 'TP02' as const, installments: [{ method: 'MP05', amount: 183000, dueDate: '2026-12-02', iban: own.iban }] }
    const sale = { docType: 'TD01' as const, grossTotal: 183000, paymentTerms: terms, bank: own }
    expect(invoicePaymentOf(sale)).toEqual({ method: 'MP05', bank: own, instalments: [{ dueDate: '2026-12-02', amountMinor: 183000 }] })
    // The invoice names another account than the company's of today: that one, without the bank's name nobody knows here.
    const other = { ...sale, paymentTerms: { ...terms, installments: [{ ...terms.installments[0]!, iban: 'IT99X0000000000000000000009' }] } }
    expect(invoicePaymentOf(other)!.bank).toEqual({ iban: 'IT99X0000000000000000000009' })
    // No terms at all: the company's account.
    expect(invoicePaymentOf({ ...sale, paymentTerms: null })).toEqual({ method: null, bank: own, instalments: [] })
    expect(invoicePaymentOf({ ...sale, docType: 'TD04' })).toBeNull()
    expect(invoicePaymentOf({ ...sale, docType: 'TD02', paymentTerms: { condition: 'TP03', installments: terms.installments } })).toBeNull()
    expect(invoicePaymentOf({ ...sale, grossTotal: 0 })).toBeNull()
    expect(invoiceCopyOf(issued({ docType: 'TD01', bank: own, termsWords: 'Bonifico 30 gg', paperCausale: 'In the paper only' }), 'it')).toMatchObject({ paymentTerms: 'Bonifico 30 gg', payment: { bank: own }, notes: 'In the paper only' })
  })

  it('nothing the paper adds goes into the e-invoice', () => {
    const plain = buildFatturaPa(fatturaPaInputOf(issued())).xml
    expect(buildFatturaPa(fatturaPaInputOf(issued({ bank: { iban: 'IT00X0000000000000000000000' }, termsWords: 'Bonifico 30 gg', paperCausale: 'In the paper only' }))).xml).toBe(plain)
  })

  it('the company and the customer say what FatturaPA still needs', () => {
    expect(sellerOf({ ...company, regimeFiscale: null }).issues.map((issue) => issue.path)).toEqual(['company/regimeFiscale'])
    expect(billToOf({ legalName: 'X', identity: null, address: null }).issues.map((issue) => issue.path)).toEqual(['party/taxIdentity', 'party/addresses'])
    // It says what to add and where.
    expect(billToOf({ legalName: 'X', identity: null, address: null }).issues[0]!.message).toBe(NO_TAX_DETAILS)
    expect(NO_TAX_DETAILS).toMatch(/Terms & requirements.*Tax identity & e-invoice/)
    expect(billToOf({ legalName: 'Beispiel GmbH', identity: { country: 'DE', taxMode: 'EU_B2B', vatNumber: 'DE999999999', fiscalCode: null, sdiRecipientCode: null, pec: null }, address: { line1: 'Musterstraße 1', postalCode: '10115', city: 'Berlin', country: 'DE' } }).billTo).toMatchObject({ kind: 'FOREIGN', country: 'DE', taxId: '999999999' })
  })
})

describe('the checks before issue, in plain words', () => {
  const totals = computeInvoiceTotals([{ kind: 'GOODS', description: 'Giacca', quantity: '1', unitPrice: '1000', vat: nonTaxable('N3.2', LEGAL_WORDING.INTRA_EU_SUPPLY) }], 'NET', 'EUR')
  const facts = (overrides: Partial<IssueFacts> = {}): IssueFacts => ({
    docType: 'TD01',
    currency: 'EUR',
    party: { status: 'ACTIVE', legalName: 'Beispiel GmbH' },
    taxMode: 'EU_B2B',
    warnings: [],
    vies: { state: 'VALID', message: 'Valid.' },
    lineNatures: ['N3.2'],
    stored: { ...totals, vatSummary: totals.vatSummary },
    computed: totals,
    lineIssues: [],
    dataIssues: [],
    fatturaPa: [],
    ...overrides,
  })
  it('passes a sound invoice', () => expect(issueProblems(facts())).toEqual([]))
  it('says one mistake of our own company once: by its name, not also as what the file refuses', () => {
    const ours = [{ path: 'company/province', message: 'made up' }]
    const file = [{ path: 'seller.address.province', code: 'PROVINCE_INVALID', message: 'made up' }, { path: 'seller.name', code: 'REQUIRED', message: 'made up' }] as never
    expect(issueProblems(facts({ dataIssues: ours, fatturaPa: file })).map((problem) => problem.path)).toEqual(['company/province', 'seller.name'])
    // Said by nobody else, the file's own line stays.
    expect(issueProblems(facts({ fatturaPa: file })).map((problem) => problem.path)).toEqual(['seller.address.province', 'seller.name'])
  })
  it('refuses a blocked customer, a zero-rated EU sale without VIES proof, broken totals', () => {
    expect(issueProblems(facts({ party: { status: 'BLOCKED', legalName: 'Beispiel GmbH' } })).map((problem) => problem.code)).toEqual(['PARTY_BLOCKED'])
    expect(issueProblems(facts({ vies: { state: 'EXPIRED', message: 'The last valid check is older than 30 days.' } }))[0]).toMatchObject({ code: 'NO_VIES_PROOF', path: 'party/vies' })
    expect(issueProblems(facts({ stored: { ...totals, grossTotal: 1, netTotal: 1 } })).map((problem) => problem.code)).toEqual(['TOTALS'])
  })
  it('VAT 0 for a business of the EU stops once the customer is none by its details of today; a credit note repeats its invoice', () => {
    const now = (taxMode: 'IT_B2B' | 'EXTRA_EU') => facts({ taxMode, vies: { state: 'NOT_APPLICABLE', message: '' } })
    expect((['IT_B2B', 'EXTRA_EU'] as const).map((mode) => issueProblems(now(mode)).map((problem) => problem.code))).toEqual([['VAT_CHANGED'], ['VAT_CHANGED']])
    expect(issueStops(issueProblems(now('IT_B2B'))).stops).toHaveLength(1)
    expect(issueProblems({ ...now('IT_B2B'), docType: 'TD04' }).map((problem) => problem.code)).not.toContain('VAT_CHANGED')
    expect(issueProblems({ ...now('EXTRA_EU'), lineNatures: ['N3.1'] })).toEqual([])
  })
  it('owr-ov-d1 (BLOCKS D54): a blocked customer is a warning passed with a reason, never a stop; an archived one still stops', () => {
    const blocked = issueProblems(facts({ party: { status: 'BLOCKED', legalName: 'Beispiel GmbH' } }))
    expect(issueStops(blocked)).toEqual({
      stops: [],
      warnings: [{ code: 'PARTY_BLOCKED', words: 'Beispiel GmbH is blocked: the invoice is issued to it only with your reason (or unblock it first, if that is right).', said: { en: expect.stringContaining('is blocked'), it: 'Beispiel GmbH è bloccato: la fattura si emette solo con un tuo motivo (oppure prima sbloccalo, se è giusto).' }, overridable: true }],
    })
    const archived = issueProblems(facts({ party: { status: 'ARCHIVED', legalName: 'Beispiel GmbH' } }))
    expect(issueStops(archived).stops.map((problem) => problem.code)).toEqual(['PARTY_ARCHIVED'])
    expect(issueStops(archived).warnings).toEqual([])
  })
  it('owr-s2-ov3 (BLOCKS A17): an order made without its PO number is asked again at the invoice — a warning passed with a reason', () => {
    const split = issueStops([{ code: 'PO_NUMBER_REQUIRED', path: 'order/customerRef', message: "Order SO-7: the customer's PO number is still to follow." }])
    expect(split).toEqual({ stops: [], warnings: [{ code: 'PO_NUMBER_REQUIRED', words: "Order SO-7: the customer's PO number is still to follow.", overridable: true }] })
  })
  it('a TD02 never invoices more than its deposit request asks', () => {
    const problems = issueProblems(facts({ docType: 'TD02', deposit: { status: 'PAID', currency: 'EUR', amount: 100000, invoicedGross: 50000 } }))
    expect(problems.map((problem) => problem.code)).toEqual(['DEPOSIT_OVER_REQUEST'])
    expect(problems[0]!.message).toContain('1000.00 EUR')
  })
})

describe('the invoice of a deposit waits before it takes its number', () => {
  it('ten minutes after the money was written down, never below nothing', () => {
    expect(depositInvoiceWaitMs('2026-12-01T10:00:00.000Z', new Date('2026-12-01T10:00:00.000Z'))).toBe(600_000)
    expect(depositInvoiceWaitMs('2026-12-01T10:00:00.000Z', new Date('2026-12-01T10:09:00.000Z'))).toBe(60_000)
    expect(depositInvoiceWaitMs('2026-12-01T10:00:00.000Z', new Date('2026-12-01T11:00:00.000Z'))).toBe(0)
  })
})
