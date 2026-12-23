import { describe, expect, it } from 'vitest'
import { partnerSentence, topicOfNotice } from './messages'
import { isLaterAct, leavingStands, orderIsConfirmed, UNDO_NOTICE_EVENTS, UNDO_NOTICE_WAIT_MS, undoNoticeWaitMs } from './undo-wait'

/** The notice of an act with an Undo waits a little longer than the button stands, and is not told when the act was taken back. */
const at = '2026-12-22T09:00:00.000Z'
const after = (ms: number): Date => new Date(Date.parse(at) + ms)

describe('how long a notice waits', () => {
  it('12 seconds from the act, longer than the 10 the button stands; what is left of them when the event comes later', () => {
    expect(UNDO_NOTICE_WAIT_MS).toBe(12_000)
    for (const type of UNDO_NOTICE_EVENTS) {
      expect(undoNoticeWaitMs({ type, occurredAt: at }, after(0)), type).toBe(12_000)
      expect(undoNoticeWaitMs({ type, occurredAt: at }, after(5_000)), type).toBe(7_000)
      expect(undoNoticeWaitMs({ type, occurredAt: at }, after(60_000)), type).toBe(0)
    }
  })
  it('never more than 12 seconds, whatever the clocks say; a time it cannot read waits them all', () => {
    expect(undoNoticeWaitMs({ type: 'shipment.status_changed', occurredAt: at }, after(-60_000))).toBe(12_000)
    expect(undoNoticeWaitMs({ type: 'shipment.status_changed', occurredAt: 'x' }, after(0))).toBe(12_000)
  })
  it('a message goes at once, but for one the office can take back with a press', () => {
    const posted = (payload: unknown) => undoNoticeWaitMs({ type: 'thread.message_posted', occurredAt: at, payload }, after(2_000))
    expect([posted({ undoable: true }), posted({}), posted(null), posted({ undoable: 'yes' })]).toEqual([10_000, 0, 0, 0])
    expect(undoNoticeWaitMs({ type: 'invoice.issued', occurredAt: at, payload: { undoable: true } }, after(0))).toBe(0)
  })
  it('any other event goes at once: a message, an invoice, a new date', () => {
    for (const type of ['thread.message_posted', 'invoice.issued', 'sales_order.promise_changed', 'partner_task.opened']) expect(undoNoticeWaitMs({ type, occurredAt: at }, after(0)), type).toBe(0)
  })
})

describe('whether the act still stands', () => {
  it('a leaving: out or arrived since; packed again or cancelled: not', () => {
    for (const status of ['SHIPPED', 'DELIVERED', 'RETURNED']) expect(leavingStands({ status, shippedAt: after(0) }, { occurredAt: at }), status).toBe(true)
    for (const status of ['DRAFT', 'PACKED', 'CANCELLED']) expect(leavingStands({ status, shippedAt: null }, { occurredAt: at }), status).toBe(false)
  })
  it('taken back and shipped once more: the first leaving is not told, the second is', () => {
    const again = { status: 'SHIPPED', shippedAt: after(6_000) }
    expect(leavingStands(again, { occurredAt: at })).toBe(false)
    expect(leavingStands(again, { occurredAt: after(6_000).toISOString() })).toBe(true)
  })
  it('a leaving typed in later keeps its own earlier time: it is told', () => {
    expect(leavingStands({ status: 'SHIPPED', shippedAt: after(-86_400_000) }, { occurredAt: at })).toBe(true)
    expect(isLaterAct(null, { occurredAt: at })).toBe(false)
    expect(isLaterAct(after(500), { occurredAt: at })).toBe(false)
  })
  it('an order is confirmed until it waits for our yes again or is cancelled', () => {
    expect(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED'].every(orderIsConfirmed)).toBe(true)
    expect(['PENDING_APPROVAL', 'CANCELLED'].some(orderIsConfirmed)).toBe(false)
  })
})

describe('"waiting for our yes again"', () => {
  it('names the customer\'s own order, in both languages, as order news', () => {
    const notice = { messageKey: 'portal.order.waiting_again', recordLabel: '#12', params: { yourKind: 'ORDER', yourSeq: 12 } }
    expect(partnerSentence(notice, 'en', 'Factory Spa', 'Europe/Rome')).toBe('Your order 12 is waiting for our yes again: please pay nothing yet')
    expect(partnerSentence(notice, 'it', 'Factory Spa', 'Europe/Rome')).toBe('Il vostro ordine 12 è di nuovo in attesa della nostra conferma: per ora non pagate nulla')
    expect(topicOfNotice(notice, () => null)).toBe('ORDERS')
  })
})
