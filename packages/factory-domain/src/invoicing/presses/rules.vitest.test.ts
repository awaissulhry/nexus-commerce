import { describe, expect, it } from 'vitest'
import { invoiceMail, onePerCustomer, PRESS_UNDO_SECONDS, PRESS_WAIT_MS, pressUndoRefusal, pressWaitMs, type InvoiceMailFacts } from './rules'

/** The press that waits on the server: how long, what Undo answers, how picked goods become invoices, the words of the mail. */
describe('the seconds of a press', () => {
  it('the server waits longer than the button stands, never below zero', () => {
    expect(PRESS_WAIT_MS).toBeGreaterThan(PRESS_UNDO_SECONDS * 1000)
    const now = new Date('2026-11-13T09:00:00.000Z')
    expect(pressWaitMs('2026-11-13T09:00:12.000Z', now)).toBe(12_000)
    expect(pressWaitMs('2026-11-13T08:00:00.000Z', now)).toBe(0)
  })
  it('only a waiting press is taken back; a done one says so', () => {
    expect(pressUndoRefusal('WAITING')).toBeNull()
    expect(pressUndoRefusal('ACTED')).toBe('ACTED')
    expect(pressUndoRefusal('DONE')).toBe('ACTED')
    expect(pressUndoRefusal('TAKEN_BACK')).toBe('TAKEN_BACK')
  })
})

describe('what was picked becomes one invoice for each customer', () => {
  const row = (partyId: string, ddtId: string | null, over: Partial<{ companyId: string; currency: string; shipmentId: string; salesOrderId: string; leftOn: string }> = {}) => ({ companyId: 'c', partyId, currency: 'EUR', ddtId, shipmentId: null, leftOn: '2026-11-12', ...over })
  it('delivery notes of one customer and month together, in the order picked, none twice', () => {
    expect(onePerCustomer([row('a', '1'), row('b', '2'), row('a', '3'), row('a', '1')])).toEqual([{ ddtIds: ['1', '3'] }, { ddtIds: ['2'] }])
  })
  it('another month, another money and another company are invoices of their own', () => {
    expect(onePerCustomer([row('a', '1'), row('a', '2', { leftOn: '2026-10-30' }), row('a', '3', { currency: 'CHF' }), row('a', '4', { companyId: 'd' })])).toHaveLength(4)
  })
  it('goods without a delivery note each their own, with the order they bill', () => {
    expect(onePerCustomer([row('a', null, { shipmentId: 's', salesOrderId: 'o1' }), row('a', null, { shipmentId: 's', salesOrderId: 'o2' })])).toEqual([
      { shipmentId: 's', salesOrderId: 'o1' },
      { shipmentId: 's', salesOrderId: 'o2' },
    ])
  })
})

describe('the mail of an invoice', () => {
  const facts: InvoiceMailFacts = { language: 'en', creditNote: false, number: 'INV-7', issueDate: '2026-11-13', total: 12_200, currency: 'EUR', dueDate: '2026-12-13', open: 12_200, orders: ['SO-1'], contactName: 'Bianca', companyName: 'Seed Factory', message: 'Thank you.', senderName: 'Fiona' }
  it('names the invoice, its sum and its day, and the words of the person', () => {
    const mail = invoiceMail(facts)
    expect(mail.subject).toContain('INV-7')
    for (const part of ['Dear Bianca', 'order SO-1', 'Thank you.', 'Fiona']) expect(mail.body).toContain(part)
    expect(mail.body).toMatch(/Please pay it by/)
  })
  it('asks for no money when nothing is open, and never on a credit note; Italian in Italian', () => {
    expect(invoiceMail({ ...facts, open: 0 }).body).not.toMatch(/Please pay/)
    const credit = invoiceMail({ ...facts, language: 'it', creditNote: true })
    expect(credit.body).toContain('nota di credito')
    expect(credit.body).not.toContain('Da pagare')
  })
})
