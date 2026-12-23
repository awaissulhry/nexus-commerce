import { describe, expect, it } from 'vitest'
import { invoiceMail, onePerCustomer, mayAskAnother, PRESS_UNDO_SECONDS, PRESS_WAIT_MS, pressGoesAt, pressUndoRefusal, pressWaitMs, seenOtherwise, undoSecondsLeft, type InvoiceMailFacts } from './rules'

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
    // Goods sold on 90 days do not fall due with goods sold on 30.
    expect(onePerCustomer([{ ...row('a', '1'), terms: 'net-30' }, { ...row('a', '2'), terms: 'net-90' }, { ...row('a', '3'), terms: 'net-30' }])).toEqual([{ ddtIds: ['1', '3'] }, { ddtIds: ['2'] }])
  })
  it('goods without a delivery note each their own, with the order they bill', () => {
    expect(onePerCustomer([row('a', null, { shipmentId: 's', salesOrderId: 'o1' }), row('a', null, { shipmentId: 's', salesOrderId: 'o2' })])).toEqual([
      { shipmentId: 's', salesOrderId: 'o1' },
      { shipmentId: 's', salesOrderId: 'o2' },
    ])
  })
})

describe('the mail of an invoice', () => {
  const facts: InvoiceMailFacts = { language: 'en', creditNote: false, number: 'INV-7', issueDate: '2026-11-13', total: 12_200, currency: 'EUR', payBy: [{ dueDate: '2026-12-13', amountMinor: 12_200 }], open: 12_200, orders: ['SO-1'], contactName: 'Bianca', companyName: 'Seed Factory', message: 'Thank you.', senderName: 'Fiona' }
  it('names the invoice, its sum and its day, and the words of the person', () => {
    const mail = invoiceMail(facts)
    expect(mail.subject).toContain('INV-7')
    for (const part of ['Dear Bianca', 'order SO-1', 'Thank you.', 'Fiona']) expect(mail.body).toContain(part)
    expect(mail.body).toMatch(/Please pay it by/)
  })
  it('asks for no money when nothing is open, and never on a credit note; Italian in Italian', () => {
    expect(invoiceMail({ ...facts, open: 0 }).body).not.toMatch(/Please pay/)
    // A deposit they paid before is not asked again.
    const rest = invoiceMail({ ...facts, before: 5_000 }).body
    expect(rest).toMatch(/You paid .*50\.00.* already: .*72\.00.* is left\./)
    expect(rest).toMatch(/Please pay it by/)
    expect(invoiceMail({ ...facts, open: 7_200, paid: 5_000 }).body).toMatch(/You paid .*50\.00.* already: .*72\.00.* is left\./)
    expect(invoiceMail({ ...facts, before: facts.open + 5 }).body).toContain('It is paid already: thank you.')
    expect(invoiceMail({ ...facts, before: facts.open + 5 }).body).not.toMatch(/Please pay/)
    // The deposits the paper takes off are told with their day, and one sum is left; a later payment is in the sum too.
    const deposit = { ...facts, before: 1_000, paidBefore: [{ day: '2026-12-01', amountMinor: 1_000, takenOff: true }, { day: '2026-12-02', amountMinor: 99, takenOff: false }] }
    expect(invoiceMail(deposit).body).toMatch(/Deposit paid on 1 Dec 2026: €10\.00\.\nStill to pay: €112\.00\./)
    expect(invoiceMail(deposit).body).not.toContain('0.99')
    expect(invoiceMail({ ...deposit, language: 'it' }).body).toMatch(/Acconto pagato il .*\nResta da pagare: /)
    expect(invoiceMail({ ...deposit, before: 0, paid: 3_000, open: 9_200 }).body).toMatch(/Deposit paid on 1 Dec 2026: €10\.00\.\nIn all you paid €30\.00, the deposit included\. Still to pay: €92\.00\./)
    expect(invoiceMail({ ...facts, before: facts.total, paidBefore: [{ day: '2026-12-01', amountMinor: facts.total, takenOff: true }] }).body).toMatch(/It is paid already/)
    expect(invoiceMail({ ...facts, before: facts.total, paidBefore: [{ day: '2026-12-01', amountMinor: facts.total, takenOff: true }] }).body).not.toMatch(/Please pay/)
    // A first part delivery of 122, a deposit of 200 paid before: nothing to pay, and the rest is told.
    const small = invoiceMail({ ...facts, before: facts.total, kept: 7_800 }).body
    expect(small).toMatch(/It is paid already: thank you\.\n€78\.00 of your deposit stays for your next invoice\./)
    expect(small).not.toMatch(/Please pay/)
    expect(invoiceMail({ ...facts, language: 'it', open: 0, kept: 7_800 }).body).toMatch(/Del vostro acconto restano .*78,00.* per la prossima fattura\./)
    expect(invoiceMail({ ...facts, creditNote: true, kept: 7_800 }).body).not.toContain('78')
    // Nothing more will be invoiced: it is theirs.
    const over = invoiceMail({ ...facts, before: facts.total, kept: 7_800, stays: 'OVER' }).body
    expect(over).toContain('You paid €78.00 more than the order asks: tell us if we send it back or keep it for your next order.')
    expect(over).not.toContain('next invoice')
    // An invoice is still open and it lies on none: only that is said.
    const notHere = invoiceMail({ ...facts, before: 0, kept: 7_800, stays: 'NOT_HERE' }).body
    expect(notHere).toContain('€78.00 of your deposit is not on this invoice.')
    expect(notHere).not.toMatch(/next invoice|more than the order/)
    // Given back since: the paper still takes it off, the mail says what is true now.
    const back = invoiceMail({ ...deposit, before: 0 }).body
    expect(back).toMatch(/€10\.00 of the deposit on the invoice is no longer counted here\.\nStill to pay: €122\.00\./)
    expect(back).not.toContain('Deposit paid')
    // A credit note in between is named.
    expect(invoiceMail({ ...deposit, credited: 2_000, open: 10_200 }).body).toMatch(/Deposit paid on 1 Dec 2026: €10\.00\.\nCredit note: €20\.00\.\nStill to pay: €92\.00\./)
    expect(invoiceMail({ ...facts, language: 'it', credited: facts.total, open: 0 }).body).toMatch(/Nota di credito: .*\nNon c’è più niente da pagare\./)
    // Two parts are asked, each on its day.
    expect(invoiceMail({ ...facts, payBy: [{ dueDate: '2027-01-31', amountMinor: 6_100 }, { dueDate: '2027-02-28', amountMinor: 6_100 }] }).body).toContain('Please pay: €61.00 by 31 Jan 2027, €61.00 by 28 Feb 2027. The account stands on the invoice.')
    const credit = invoiceMail({ ...facts, language: 'it', creditNote: true })
    expect(credit.body).toContain('nota di credito')
    expect(credit.body).not.toContain('Da pagare')
  })
})

describe('one press of several rows', () => {
  const pressed = new Date('2026-12-01T10:00:00.000Z')
  const after = (ms: number) => new Date(pressed.getTime() + ms)
  it('goes at one moment with room for each row, and never shows more seconds of Undo than are left', () => {
    expect([1, 2, 50].map((rows) => pressGoesAt(pressed, rows).getTime() - pressed.getTime())).toEqual([12_000, 13_000, 61_000])
    const twenty = pressGoesAt(pressed, 20)
    expect([400, 9_000, 14_000, 40_000].map((ms) => undoSecondsLeft(twenty, after(ms), 20))).toEqual([10, 10, 6, 1])
    expect(undoSecondsLeft(pressGoesAt(pressed, 1), after(300), 1)).toBe(10)
    // The rows before took too long: another one would cost the first ones their Undo.
    expect([5_000, 12_000].map((ms) => mayAskAnother(twenty, after(ms), 20))).toEqual([true, false])
  })
  it('is refused when its sum is not the one that was seen; a cent of rounding is no other sum', () => {
    const now = { gross: 102_480, goodsLines: [42_000, 42_000] }
    expect([{ gross: 102_480 }, { goods: 84_001 }, {}].map((seen) => seenOtherwise(seen, now))).toEqual([false, false, false])
    expect([{ gross: 102_479 }, { goods: 80_000 }, { gross: 102_480, goods: 90_000 }].map((seen) => seenOtherwise(seen, now))).toEqual([true, true, true])
  })
})
