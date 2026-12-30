import { describe, expect, it } from 'vitest'
import { composeDocument } from '../../documents/compose'
import { DOCUMENT_LAYOUTS } from '../../documents/layouts'
import type { CompanyLegal } from '../../documents/model'
import { groupOrders, orderImporter, ORDER_IMPORT_EXAMPLES } from '../order-import/importer'
import { closedSeasonWords, seasonNotice, seasonProblems, seasonState } from '../seasons/rules'
import { confirmationDocument, confirmationFingerprint, confirmationMail, confirmationNumber, ppeWords, type CustomerOrder } from './confirmation'
import { discountPctOf, planSplit, priorityOf, salesOrderFacts, SALES_ORDER_FIELDS, type SplitSourceLine } from './rules'

/** Orders in depth (B-W2b-303): priority, split, the SALES_ORDER facts, the confirmation, seasons, the sheet import. Made-up data. */

describe('priority and the urgent flag (SAL-207)', () => {
  it('URGENT carries its reason, one line; no other level takes one', () => {
    expect(priorityOf({ priorityLevel: 'URGENT', urgentReason: '  Race on Sunday (made-up) ' })).toEqual({ priorityLevel: 'URGENT', urgentReason: 'Race on Sunday (made-up)' })
    expect(priorityOf({ priorityLevel: 'URGENT' })).toMatchObject([{ path: 'body/urgentReason', message: 'Say why the order is urgent.' }])
    expect(priorityOf({ priorityLevel: 'URGENT', urgentReason: 'two\nlines' })).toEqual([expect.objectContaining({ path: 'body/urgentReason' })])
    expect(priorityOf({ priorityLevel: 'URGENT', urgentReason: 'x'.repeat(501) })).toEqual([expect.objectContaining({ path: 'body/urgentReason' })])
    expect(priorityOf({ priorityLevel: 'HIGH', urgentReason: 'Not with HIGH' })).toMatchObject([{ path: 'body/urgentReason', message: 'A reason goes with Urgent only: leave it out for this level.' }])
    expect(priorityOf({ priorityLevel: 'LOW', urgentReason: '  ' })).toEqual({ priorityLevel: 'LOW', urgentReason: null })
  })
})

const line = (id: string, seq: number, sizes: [string, number][], extra: Partial<SplitSourceLine> = {}): SplitSourceLine => ({ id, seq, kind: 'SIZE_GRID', closedShort: false, sizes: sizes.map(([size, quantity]) => ({ size, quantity })), hasDeliveries: false, hasOptions: false, ...extra })

describe('several orders from one (SAL-201)', () => {
  const source = [line('a', 10, [['50', 4], ['52', 6]]), line('b', 20, [['48', 2]], { hasDeliveries: true }), line('f', 30, [], { kind: 'FEE' })]

  it('moves a whole line and some sizes of another into two parts; the order keeps the rest', () => {
    const plan = planSplit(source, [{ lines: [{ lineId: 'b' }] }, { lines: [{ lineId: 'a', sizes: [{ size: '52', quantity: 2 }] }] }])
    if (Array.isArray(plan)) throw new Error(JSON.stringify(plan))
    expect(plan.parts).toEqual([[{ lineId: 'b', seq: 20, whole: true, sizes: [{ size: '48', quantity: 2 }] }], [{ lineId: 'a', seq: 10, whole: false, sizes: [{ size: '52', quantity: 2 }] }]])
    expect(plan.leaving).toEqual(['b'])
    expect([...plan.remaining.entries()]).toEqual([
      ['a', [{ size: '50', quantity: 4 }, { size: '52', quantity: 4 }]],
      ['f', []],
    ])
  })

  it('s2-lines-tabs (R6): a line a change took out is no line the order keeps: moving every other one is refused as before', () => {
    const out = line('x', 5, [['50', 3]], { closedShort: true, takenOut: true })
    expect(planSplit([out, line('a', 10, [['50', 1]])], [{ lines: [{ lineId: 'a' }] }])).toMatchObject([{ path: 'body/parts', message: 'The order keeps at least one line: move less, or change the order itself.' }])
    const plan = planSplit([out, ...source], [{ lines: [{ lineId: 'b' }] }])
    if (Array.isArray(plan)) throw new Error(JSON.stringify(plan))
    expect([...plan.remaining.keys()]).toEqual(['x', 'a', 'f'])
  })

  it('refuses in words: a line twice, more than the order has, a size it lacks, part of a scheduled line, a fee, everything', () => {
    expect(planSplit(source, [])).toEqual([expect.objectContaining({ path: 'body/parts' })])
    expect(planSplit(source, [{ lines: [{ lineId: 'a' }, { lineId: 'a' }] }])).toMatchObject([{ path: 'body/parts/0/lines/1/lineId', message: 'Line 10 is named twice in this part.' }])
    expect(planSplit(source, [{ lines: [{ lineId: 'a', sizes: [{ size: '52', quantity: 4 }] }] }, { lines: [{ lineId: 'a', sizes: [{ size: '52', quantity: 3 }] }] }])).toMatchObject([{ path: 'body/parts/1/lines/0/sizes/0/quantity', message: 'Line 10 has 2 of size 52 left to move, not 3.' }])
    expect(planSplit(source, [{ lines: [{ lineId: 'a', sizes: [{ size: '56', quantity: 1 }] }] }])).toMatchObject([{ path: 'body/parts/0/lines/0/sizes/0/size', message: 'Line 10 has no size 56.' }])
    expect(planSplit(source, [{ lines: [{ lineId: 'b', sizes: [{ size: '48', quantity: 1 }] }] }])).toMatchObject([{ path: 'body/parts/0/lines/0/sizes', message: 'Line 20 has a delivery schedule: it moves whole or stays.' }])
    expect(planSplit(source, [{ lines: [{ lineId: 'f' }] }])).toMatchObject([{ path: 'body/parts/0/lines/0/lineId', message: 'Line 30 is a fee: it stays on this order.' }])
    expect(planSplit([line('a', 10, [['50', 1]])], [{ lines: [{ lineId: 'a' }] }])).toMatchObject([{ path: 'body/parts', message: 'The order keeps at least one line: move less, or change the order itself.' }])
    expect(planSplit(source, [{ lines: [{ lineId: 'zz' }] }])).toMatchObject([{ path: 'body/parts/0/lines/0/lineId', message: 'Not a line of this order.' }])
  })
})

describe('the SALES_ORDER facts (SAL-205)', () => {
  it('the value (net, price grain), the discount off the list from the waterfalls, lines, pieces, customer, priority', () => {
    const lines = [
      { kind: 'SIZE_GRID', quantity: 10, unitPrice: '90.000000', priceSteps: [{ kind: 'LIST', unitPrice: '100' }, { kind: 'NET', unitPrice: '90' }] },
      { kind: 'SIZE_GRID', quantity: 10, unitPrice: '100', priceSteps: null },
      { kind: 'FEE', quantity: 1, unitPrice: '50', priceSteps: null },
    ]
    expect(discountPctOf(lines)).toBe('10.00')
    expect(discountPctOf([lines[1]!])).toBeNull()
    expect(discountPctOf([{ kind: 'SIZE_GRID', quantity: 1, unitPrice: '120', priceSteps: [{ kind: 'LIST', unitPrice: '100' }] }])).toBe('0.00')
    expect(salesOrderFacts({ currency: 'EUR', netAmount: 195_000, customerCode: 'CLI-EX', priorityLevel: 'HIGH', fromQuote: true, lines })).toEqual({ orderValue: '1950', discountPct: '10.00', currency: 'EUR', lineCount: 3, pieces: 20, customerCode: 'CLI-EX', priorityLevel: 'HIGH', fromQuote: true })
    expect(SALES_ORDER_FIELDS.find((field) => field.id === 'orderValue')).toMatchObject({ grain: 'price' })
    // The seeded rule's two facts exist (approvals seed "Large orders or deep discounts").
    expect(SALES_ORDER_FIELDS.map((field) => field.id)).toEqual(expect.arrayContaining(['orderValue', 'discountPct']))
  })
})

const ORDER: CustomerOrder = {
  customerSeq: 12,
  version: 2,
  date: '2026-11-13',
  language: 'en',
  currency: 'EUR',
  priceBasis: 'NET',
  orderDate: '2026-11-10',
  customerRef: 'PO-EX-7',
  quote: { customerSeq: 3, revision: 2 },
  promiseDate: '2027-02-01',
  paymentTerms: '30 days end of month',
  deliveryTerms: 'DAP Milano (Delivered at place)',
  shipComplete: true,
  season: { code: 'FW27', name: 'Autumn-winter 2027' },
  party: { name: 'Moto Esempio S.r.l.', address: { line1: 'Via dei Tigli 4', postalCode: '40100', city: 'Bologna', province: 'BO', country: 'IT' }, vatNumber: 'IT00000000000', fiscalCode: null, email: 'acquisti@moto-esempio.example' },
  shipTo: { name: 'Warehouse', line1: 'Via del Porto 1', postalCode: '20100', city: 'Milano', country: 'IT' },
  lines: [{ seq: 10, code: 'JK-210 BLK', description: 'Racing jacket', ppe: 'PPE cat. II · EN 17092-4 · class AA', quantity: 6, unitPrice: '90', listUnitPrice: '100', netAmount: 54_000, vatAmount: 11_880, sizes: [{ size: '50', quantity: 2, unitPrice: null }, { size: '52', quantity: 4, unitPrice: null }], deliveries: [{ date: '2027-01-15', quantity: 2 }, { date: '2027-02-01', quantity: 4 }] }],
  totals: { net: 54_000, vat: [{ rate: '22.00', nature: null, taxable: 54_000, vat: 11_880 }], gross: 65_880 },
  deposit: { amount: 19_764, kind: 'ACCONTO' },
}

const COMPANY: CompanyLegal = { legalName: 'Pelletteria Esempio S.r.l.', address: { line1: 'Via Esempio 1', postalCode: '50100', city: 'Firenze', province: 'FI', country: 'IT' }, vatNumber: 'IT00000000001', fiscalCode: '00000000001', reaOffice: 'FI', reaNumber: '000000', shareCapital: '10000.00', currency: 'EUR' }

describe('the order confirmation (SAL-208)', () => {
  it('composes the fixed ORDER_CONFIRMATION layout: lines with sizes, PPE class and deliveries, the discount, the references and terms', () => {
    const document = confirmationDocument(ORDER, (minor) => `€ ${(minor / 100).toFixed(2)}`)
    // Q2b = A (next round PR-12, D6): the customer's own number and the version, never the office's SO-….
    expect(document).toMatchObject({ type: 'ORDER_CONFIRMATION', number: '#12 v2', deliveryDate: '2027-02-01', deliveryTerms: 'DAP Milano (Delivered at place)' })
    expect(document.lines[0]).toMatchObject({ code: 'JK-210 BLK', quantity: '6', uom: 'pcs', unitPrice: '90', discountPercent: '10', amountMinor: 54_000 })
    expect(document.lines[0]!.description).toContain('Sizes: 50×2 · 52×4')
    expect(document.lines[0]!.description).toContain('PPE cat. II · EN 17092-4 · class AA')
    expect(document.lines[0]!.description).toContain('Deliveries: 15 Jan 2027 × 2 · 1 Feb 2027 × 4')
    // The sizes are still to come: the customer reads the size in their own words, to check it.
    const asked = (language: 'it' | 'en') => confirmationDocument({ ...ORDER, language, lines: [{ ...ORDER.lines[0]!, sizes: [], sizeAsked: '50, long arms' }] }, String).lines[0]!.description
    expect([asked('it'), asked('en')]).toEqual([expect.stringContaining('Taglia richiesta: 50, long arms'), expect.stringContaining('Size asked: 50, long arms')])
    expect(document.lines[0]!.description).not.toContain('Size asked')
    // The order as the customer names it (its PO, with the order's date), its quote by its own number: no SALES_ORDER (office) reference.
    expect(document.references).toEqual([{ kind: 'CUSTOMER_ORDER', number: 'PO-EX-7', date: '2026-11-10' }, { kind: 'QUOTE', number: '#3 v2' }])
    expect(document.notes).toContain('Season: FW27 - Autumn-winter 2027.')
    expect(document.notes).toContain('Deposit asked: € 197.64.')
    expect(DOCUMENT_LAYOUTS.ORDER_CONFIRMATION.priced).toBe(true)
    const composed = composeDocument({ ...document, company: COMPANY, sample: false })
    expect(composed.title).toBe('Order confirmation')
    expect(composed.layout).toBe('ORDER_CONFIRMATION/2')
    expect(composed.identity[0]).toEqual({ label: 'Number', value: '#12 v2' })
    expect(composed.meta.title).toBe('Order confirmation #12 v2')
  })

  it('a line whose price is still to come: the paper says so, prints no 0, and the total says what it leaves out', () => {
    const later = { ...ORDER, lines: ORDER.lines.map((line, index) => (index === 0 ? { ...line, unitPrice: '0', priceToFollow: true as const } : line)) }
    const document = confirmationDocument(later, String)
    expect(document.lines[0]).toMatchObject({ unitPrice: null, amountMinor: null, priceToFollow: true, description: expect.stringContaining('price to follow') })
    expect(document.notes).toContain('is not in the total')
    expect(confirmationDocument(ORDER, String).notes).not.toContain('is not in the total')
    const composed = composeDocument({ ...document, company: COMPANY, sample: false })
    expect(composed.type).toBe('ORDER_CONFIRMATION')
    expect(confirmationFingerprint(later)).not.toBe(confirmationFingerprint(ORDER))
  })

  it('Q2b = A: an order without a PO is named by its own number; nothing printed holds an office series', () => {
    const document = confirmationDocument({ ...ORDER, customerRef: null, quote: null }, String)
    expect(document.number).toBe('#12 v2')
    expect(document.references).toEqual([{ kind: 'CUSTOMER_ORDER', number: '#12', date: '2026-11-10' }])
    // Not given yet (a row made before the number): "—", never the office's number.
    expect(confirmationDocument({ ...ORDER, customerSeq: null, customerRef: null }, String).number).toBe('— v2')
    expect(JSON.stringify(confirmationDocument(ORDER, String))).not.toMatch(/SO-|QT-|Q-EX/)
    // The office's record of a version keeps the office's number (its versions list), never printed.
    expect(confirmationNumber('SO-2026-0012', 2)).toBe('SO-2026-0012 v2')
  })

  // owr-s2-fx4: SalesOrderLine.note is the office's floor note ("For the floor — no prices"); the confirmation carries no field for
  // it, and a line prints exactly the customer's words (its description), its sizes, PPE class and deliveries — nothing more.
  it('owr-s2-fx4: a line prints the customer’s words, sizes, PPE class and deliveries only — never a floor note', () => {
    const document = confirmationDocument(ORDER, (minor) => `€ ${(minor / 100).toFixed(2)}`)
    expect(document.lines[0]!.description).toBe('Racing jacket — Sizes: 50×2 · 52×4 — PPE cat. II · EN 17092-4 · class AA — Deliveries: 15 Jan 2027 × 2 · 1 Feb 2027 × 4')
    expect(Object.keys(ORDER.lines[0]!)).not.toContain('note')
  })

  it('an order without tax details: the total without VAT, VAT added later', () => {
    const net = ORDER.totals.net
    const document = confirmationDocument({ ...ORDER, totals: { net, vat: [], gross: net, vatLater: true } }, String)
    expect(document.totals).toEqual({ netMinor: net, vat: [], grossMinor: net, vatLater: true })
    expect(confirmationDocument(ORDER, String).totals).not.toHaveProperty('vatLater')
  })

  it('the fingerprint ignores the day and the version; anything printed changes it', () => {
    expect(confirmationFingerprint({ ...ORDER, date: '2026-12-01', version: 3 })).toBe(confirmationFingerprint(ORDER))
    expect(confirmationFingerprint({ ...ORDER, promiseDate: '2027-02-08' })).not.toBe(confirmationFingerprint(ORDER))
    // Q2b = A: the numbers printed are printed contents too.
    expect(confirmationFingerprint({ ...ORDER, quote: { customerSeq: 4, revision: 2 } })).not.toBe(confirmationFingerprint(ORDER))
    expect(confirmationNumber('SO-1', 4)).toBe('SO-1 v4')
  })

  it('the mail in the order language, or the office\'s own words; the PPE words of a style', () => {
    expect(confirmationMail({ language: 'it', number: '#12 v1', recipientName: 'Ufficio acquisti', message: null })).toEqual({ subject: "Conferma d'ordine #12 v1", body: expect.stringContaining('la conferma del vostro ordine #12 v1.') })
    expect(confirmationMail({ language: 'en', number: '#12 v1', recipientName: null, message: 'Our own words.' })).toEqual({ subject: 'Order confirmation #12 v1', body: 'Our own words.' })
    // Their own number of the order: what they look for in their mailbox. One line, however it was typed.
    expect(confirmationMail({ language: 'it', number: '#12 v1', theirs: ' PO-77\n', recipientName: null, message: null })).toEqual({ subject: "Conferma d'ordine #12 v1 (PO-77)", body: expect.stringContaining('la conferma del vostro ordine #12 v1 (PO-77).') })
    expect(confirmationMail({ language: 'en', number: '#12 v1', theirs: '  ', recipientName: null, message: null }).subject).toBe('Order confirmation #12 v1')
    expect(ppeWords({ ppeCategory: 'NOT_PPE', ppeStandard: null, ppeClass: null }, 'en')).toBeNull()
    expect(ppeWords({ ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-4', ppeClass: 'AA' }, 'it')).toBe('DPI cat. II · EN 17092-4 · classe AA')
  })
})

describe('seasons per company (SAL-277)', () => {
  it('says the database rules first, in words', () => {
    expect(seasonProblems({ code: 'FW27', name: 'Autumn 27', startsOn: '2027-01-01', endsOn: '2027-06-30', orderBookClosesOn: '2027-03-31', note: null })).toEqual([])
    expect(seasonProblems({ code: ' FW', name: '', startsOn: '2027-02-01', endsOn: '2027-01-01', orderBookClosesOn: '2027-03-01', note: null }).map((issue) => issue.path)).toEqual(['body/code', 'body/name', 'body/endsOn', 'body/orderBookClosesOn'])
    expect(closedSeasonWords('SS26')).toBe('Season SS26 is closed: name an open season, or reopen it first.')
  })

  it('reads its state on a day: open, order book closed, ended, closed', () => {
    const season = { code: 'FW27', status: 'OPEN' as const, endsOn: '2027-06-30', orderBookClosesOn: '2027-03-31' }
    expect(seasonState(season, '2027-03-31')).toBe('OPEN')
    expect(seasonState(season, '2027-04-01')).toBe('BOOK_CLOSED')
    expect(seasonState(season, '2027-07-01')).toBe('ENDED')
    expect(seasonState({ ...season, status: 'CLOSED' }, '2027-01-01')).toBe('CLOSED')
    expect(seasonNotice(season, '2027-04-01')?.en).toBe('The order book of FW27 closed on 2027-03-31.')
    expect(seasonNotice(season, '2027-01-01')).toBeNull()
  })
})

describe('import orders from a sheet (SAL-215)', () => {
  it('groups the rows by order reference, one line per style and colour; the header cells agree', () => {
    const rows = ORDER_IMPORT_EXAMPLES.map((values, index) => ({ rowNumber: index + 2, values: { ...values, quantity: Number(values.quantity) } }))
    const { orders, issues } = groupOrders(rows)
    expect(issues.every((list) => list.length === 0)).toBe(true)
    expect(orders.map((order) => order.reference)).toEqual(['1', '2'])
    expect(orders[0]!.header).toMatchObject({ customer: 'CLI-001', customerPo: 'PO-ESEMPIO-7', season: 'FW27' })
    expect(orders[0]!.lines).toEqual([{ style: 'JK-210', colour: 'BLK', unitPrice: null, note: null, sizes: [{ size: '50', quantity: 4, rowNumber: 2 }, { size: '52', quantity: 6, rowNumber: 3 }] }])
    expect(orders[1]!.header).toMatchObject({ priority: 'URGENT', urgentReason: 'Made-up race weekend' })
  })

  it('names the rows that disagree, two prices of one style and colour, an urgent order without its reason', () => {
    const { issues } = groupOrders([
      { rowNumber: 2, values: { order: 'A', customer: 'CLI-001', style: 'JK-1', colour: 'BLK', size: '50', quantity: 1, unitPrice: '10' } },
      { rowNumber: 3, values: { order: 'A', customer: 'CLI-002', style: 'JK-1', colour: 'blk', size: '52', quantity: 1, unitPrice: '11' } },
      { rowNumber: 4, values: { order: 'B', customer: 'CLI-001', style: 'JK-1', colour: 'BLK', size: '50', quantity: 1, priority: 'URGENT' } },
    ])
    expect(issues[0]!.map((issue) => issue.column)).toEqual(['customer', 'unitPrice'])
    expect(issues[1]!.map((issue) => issue.column)).toEqual(['customer', 'unitPrice'])
    expect(issues[2]).toEqual([{ column: 'urgentReason', message: 'Order B is URGENT: say why on one of its rows.', words: { en: 'Order B is URGENT: say why on one of its rows.', it: 'L’ordine B è URGENT: scrivi perché in una delle sue righe.' } }])
  })

  it('declares a key of order, style, colour and size; only new orders; a price column of the price grain', () => {
    expect(orderImporter.keyColumns).toEqual(['order', 'style', 'colour', 'size'])
    expect(orderImporter.columns.unitPrice.grain).toBe('price')
    expect(orderImporter.plan({ order: '1' }, null)).toEqual({ action: 'CREATE', after: { order: '1' } })
    expect(orderImporter.validateRow({ urgentReason: 'x', priority: 'HIGH' })).toEqual([{ column: 'urgentReason', message: 'A reason goes with URGENT only.', words: { en: 'A reason goes with URGENT only.', it: 'Un motivo si scrive solo con URGENT.' } }])
  })
})
