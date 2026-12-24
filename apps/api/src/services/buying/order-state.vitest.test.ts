/** Buying — where an order stands: the rows of the picture, one by one. Pure. "Now" is Thursday 7 January 2027, 09:12. */
import { describe, expect, it } from 'vitest'
import { inView, invoiceOf, orderState, type StateInput } from './order-state.js'

const NOW = new Date('2027-01-07T08:12:00Z')
const at = (day: string) => new Date(`${day}T09:00:00Z`)
const day = (d: string) => new Date(`${d}T00:00:00Z`)
const sent = (d: string, more = {}) => ({ mailState: 'SENT', mailError: null, createdAt: at(d), sentAt: at(d), emailTo: 'a@factory.test', ...more })
const base: StateInput = {
  status: 'DRAFT', deletedAt: null, supplierId: 's', hasAddress: true, submittedAt: null, expectedDeliveryDate: day('2027-02-01'), supplierConfirmedAt: null, supplierConfirmedDeliveryDate: null, supplierAnsweredBy: null,
  supplierOpenedAt: null, supplierDeclinedAt: null, supplierDeclineReason: null, declineSettledAt: null, supplierLinkAskedAt: null, cancelledReason: null, mail: null, moving: false, arrivedAt: null,
  pieces: 10, received: 0, closedShort: 0, totalCents: 10_000, closedShortCents: 0, supplierCountry: 'PT', invoiceCents: null, invoiceNumber: null, invoiceCheckedAt: null,
}
const see = (o: Partial<StateInput>) => { const f = orderState({ ...base, ...o }, NOW); return { state: f.state, group: f.group, mail: f.mail.word, answer: f.answer.word, late: f.due.lateDays, next: f.next } }

describe('each row of the picture', () => {
  it.each<[string, Partial<StateInput>, ReturnType<typeof see>]>([
    ['a draft', {}, { state: 'draft', group: 'to-send', mail: 'ready', answer: 'not_asked', late: 0, next: 'send' }],
    ['a draft without a day', { expectedDeliveryDate: null }, { state: 'draft', group: 'to-send', mail: 'no_date', answer: 'not_asked', late: 0, next: 'send' }],
    ['a draft whose day is over is not a late delivery', { expectedDeliveryDate: day('2027-01-01') }, { state: 'draft', group: 'to-send', mail: 'ready', answer: 'not_asked', late: 0, next: 'send' }],
    ['no supplier', { supplierId: null, hasAddress: false }, { state: 'draft', group: 'to-send', mail: 'no_supplier', answer: 'not_asked', late: 0, next: 'pick_supplier' }],
    ['waits for a yes', { status: 'REVIEW' }, { state: 'waits_for_yes', group: 'to-send', mail: 'over_limit', answer: 'not_asked', late: 0, next: 'send' }],
    ['no address', { status: 'APPROVED', hasAddress: false, mail: { ...sent('2027-01-05'), mailState: 'NO_ADDRESS', sentAt: null } }, { state: 'not_sent', group: 'to-send', mail: 'no_address', answer: 'not_asked', late: 0, next: 'add_email' }],
    ['the mail came back', { status: 'APPROVED', mail: { ...sent('2027-01-05'), mailState: 'FAILED', sentAt: null } }, { state: 'not_sent', group: 'to-send', mail: 'failed', answer: 'not_asked', late: 0, next: 'send_again' }],
    ['sending is off', { status: 'APPROVED', mail: { ...sent('2027-01-05'), mailState: 'OFF', sentAt: null } }, { state: 'not_sent', group: 'to-send', mail: 'off', answer: 'not_asked', late: 0, next: 'by_hand' }],
    ['cancelled before it left: nobody sent it', { status: 'CANCELLED' }, { state: 'cancelled', group: 'cancelled', mail: 'ready', answer: 'none', late: 0, next: 'order_again' }],
    ['sent today', { status: 'SUBMITTED', submittedAt: at('2027-01-07'), mail: sent('2027-01-07') }, { state: 'sent', group: 'with-supplier', mail: 'sent', answer: 'none', late: 0, next: 'message' }],
    ['not opened for ten days', { status: 'SUBMITTED', submittedAt: at('2026-12-28'), mail: sent('2026-12-28') }, { state: 'sent', group: 'with-supplier', mail: 'not_opened', answer: 'none', late: 0, next: 'send_again' }],
    ['they said yes', { status: 'ACKNOWLEDGED', mail: sent('2026-12-14'), supplierOpenedAt: at('2026-12-15'), supplierConfirmedAt: at('2026-12-16'), supplierConfirmedDeliveryDate: day('2027-02-01') }, { state: 'confirmed', group: 'with-supplier', mail: 'opened', answer: 'yes', late: 0, next: 'message' }],
    ['yes, but for another day', { status: 'ACKNOWLEDGED', mail: sent('2026-12-20'), supplierOpenedAt: at('2026-12-21'), supplierConfirmedAt: at('2026-12-21'), supplierConfirmedDeliveryDate: day('2027-02-12') }, { state: 'new_date', group: 'with-supplier', mail: 'opened', answer: 'other_date', late: 0, next: 'accept_date' }],
    ['yes, earlier: nothing to decide', { status: 'ACKNOWLEDGED', supplierConfirmedAt: at('2026-12-21'), supplierConfirmedDeliveryDate: day('2027-01-20') }, { state: 'confirmed', group: 'with-supplier', mail: 'by_hand', answer: 'yes', late: 0, next: 'message' }],
    ['they said no', { status: 'CANCELLED', mail: sent('2026-12-16'), supplierOpenedAt: at('2026-12-17'), supplierDeclinedAt: at('2027-01-05'), supplierDeclineReason: 'Sold out' }, { state: 'declined', group: 'with-supplier', mail: 'opened', answer: 'no', late: 0, next: 'change' }],
    ['a no that was settled', { status: 'CANCELLED', supplierDeclinedAt: at('2027-01-05'), declineSettledAt: at('2027-01-06') }, { state: 'cancelled', group: 'cancelled', mail: 'by_hand', answer: 'no', late: 0, next: 'order_again' }],
    ['on the way, three days late', { status: 'ACKNOWLEDGED', moving: true, expectedDeliveryDate: day('2027-01-04') }, { state: 'on_the_way', group: 'on-the-way', mail: 'by_hand', answer: 'none', late: 3, next: 'receive' }],
    ['due today is not late', { status: 'ACKNOWLEDGED', expectedDeliveryDate: day('2027-01-07') }, { state: 'confirmed', group: 'with-supplier', mail: 'by_hand', answer: 'none', late: 0, next: 'receive' }],
    ['partly here', { status: 'PARTIAL', received: 4 }, { state: 'partly_received', group: 'on-the-way', mail: 'by_hand', answer: 'none', late: 0, next: 'receive' }],
    ['received, no invoice', { status: 'RECEIVED', received: 10, arrivedAt: at('2027-01-05') }, { state: 'received', group: 'received', mail: 'by_hand', answer: 'none', late: 0, next: 'invoice' }],
    ['received, the invoice is more', { status: 'RECEIVED', invoiceCents: 22_000 }, { state: 'received', group: 'received', mail: 'by_hand', answer: 'none', late: 0, next: 'check_invoice' }],
    ['received, the invoice matches', { status: 'RECEIVED', invoiceCents: 10_000 }, { state: 'received', group: 'received', mail: 'by_hand', answer: 'none', late: 0, next: 'order_again' }],
    ['in the bin', { deletedAt: at('2027-01-06') }, { state: 'draft', group: 'to-send', mail: 'ready', answer: 'not_asked', late: 0, next: 'restore' }],
  ])('%s', (_name, input, want) => { expect(see(input)).toEqual(want) })

  it('the late view holds what is late, the bin only deleted ones', () => {
    const late = orderState({ ...base, status: 'ACKNOWLEDGED', expectedDeliveryDate: day('2027-01-01') }, NOW)
    expect([inView('late', late, false), inView('with-supplier', late, false), inView('all', late, true), inView('trash', late, true)]).toEqual([true, true, false, true])
  })
  it('an approver who said no: the reason stands on the draft', () => {
    expect(orderState({ ...base, cancelledReason: 'Approver declined: too many' }, NOW).sentBackReason).toBe('too many')
  })
})

describe('the invoice', () => {
  const check = (o: Partial<StateInput>) => invoiceOf({ ...base, ...o })
  it('counts without the pieces that never came', () => { expect(check({ closedShortCents: 2000, invoiceCents: 8000 })).toMatchObject({ state: 'matches', differenceCents: 0 }) })
  it('of an Italian supplier it may carry the tax', () => { expect(check({ supplierCountry: 'IT', invoiceCents: 12_200 }).state).toBe('matches') })
  it('differs, until a person says that it is right', () => {
    expect(check({ invoiceCents: 10_120 })).toMatchObject({ state: 'differs', differenceCents: 120 })
    expect(check({ invoiceCents: 10_120, invoiceCheckedAt: NOW }).state).toBe('checked')
  })
})
