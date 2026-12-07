import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { messagesFor } from '../../../../lib/i18n/messages'
import { rightRef } from '../../../../lib/i18n/rights'
import { cancelLay, newTicket, type CutOrderRecord } from './api'
import { ordersCanAs, RECORD, RECORD_CANCELLED, RECORD_LEATHER, RECORD_PLANNED } from './demo/fixtures'
import { cancelLayHeld, newLayTicketHeld, newLeatherTicketHeld, ORDERS_NAMESPACE } from './model'

/**
 * owr-s5-gh-lay (glitch hunt S5-04, P1): a started cut order could stay open for good — no door cancelled ONE lay that will not be cut,
 * and a lay (or a leather cut order) whose ticket was voided without a new one could never be started. Now the lay's ⋯ offers "Cancel
 * this lay…" (with the reason) and "New ticket", the leather cut order's ⋯ "New ticket", each held with why. Made-up data.
 */

const manager = ordersCanAs('manager')
const supervisor = ordersCanAs('supervisor')
const [LAY_1, LAY_2] = RECORD.lays as [CutOrderRecord['lays'][number], CutOrderRecord['lays'][number]]

describe('owr-s5-gh-lay (S5-04) — a lay that will not be cut, a lay left without a ticket', () => {
  it('"Cancel this lay…": a started cut order, a lay still to cut, never the last one; held with why', () => {
    expect(cancelLayHeld(RECORD, LAY_2, manager, false)).toBeNull()
    expect(cancelLayHeld(RECORD, LAY_2, supervisor, false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.cutorders.manage') } })
    expect(cancelLayHeld(RECORD, LAY_1, manager, false)).toEqual({ key: 'held.lay.done', params: { seq: 1 } })
    expect(cancelLayHeld(RECORD_PLANNED, RECORD_PLANNED.lays[1]!, manager, false)).toEqual({ key: 'held.lay.planned' })
    expect(cancelLayHeld(RECORD_CANCELLED, RECORD_CANCELLED.lays[1]!, manager, false)).toEqual({ key: 'held.lay.closed' })
    const lastOne: CutOrderRecord = { ...RECORD, lays: [{ ...LAY_1, status: 'CANCELLED' }, LAY_2] }
    expect(cancelLayHeld(lastOne, LAY_2, manager, false)).toEqual({ key: 'held.lay.last', params: { seq: 2 } })
    expect(cancelLayHeld(RECORD, LAY_2, manager, true)).toEqual({ key: 'held.busy' })
  })

  it('"New ticket" for a lay: only when its ticket was voided (none live) and it is still to cut', () => {
    expect(newLayTicketHeld(RECORD, LAY_2, manager, false)).toEqual({ key: 'held.ticket.live', params: { number: LAY_2.ticket!.number } })
    expect(newLayTicketHeld(RECORD, { ...LAY_2, ticket: null }, manager, false)).toBeNull()
    expect(newLayTicketHeld(RECORD, LAY_1, manager, false)).toEqual({ key: 'held.lay.done', params: { seq: 1 } })
    expect(newLayTicketHeld(RECORD_PLANNED, { ...RECORD_PLANNED.lays[1]!, ticket: null }, manager, false)).toEqual({ key: 'held.ticket.notReleased' })
    expect(newLayTicketHeld(RECORD, { ...LAY_2, ticket: null }, supervisor, false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.cutorders.manage') } })
  })

  it('"New ticket" for a leather cut order: only when its only ticket was voided', () => {
    const released: CutOrderRecord = { ...RECORD_LEATHER, cutOrder: { ...RECORD_LEATHER.cutOrder, status: 'RELEASED' } }
    const live = RECORD.tickets[1]!
    expect(newLeatherTicketHeld({ ...released, tickets: [{ ...live, status: 'VOID' }] }, manager, false)).toBeNull()
    expect(newLeatherTicketHeld({ ...released, tickets: [live] }, manager, false)).toEqual({ key: 'held.ticket.live', params: { number: live.number } })
    expect(newLeatherTicketHeld({ ...released, cutOrder: { ...released.cutOrder, status: 'CUT' }, tickets: [] }, manager, false)).toEqual({ key: 'held.ticket.notReleased' })
  })

  it('the calls: the cut order’s version, the lay, one key per write', async () => {
    const sent: { path: string; body: unknown; key: string | undefined }[] = []
    const api = { post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => (sent.push({ path, body: options.body, key: options.idempotencyKey }), RECORD) } as unknown as ApiClient
    await cancelLay(api, 'co-1', 'lay-2', { version: 7, reason: 'The fabric ran out' }, 'key-1')
    await newTicket(api, 'co-1', { version: 8, layId: 'lay-2' }, 'key-2')
    await newTicket(api, 'co-2', { version: 3 }, 'key-3')
    expect(sent).toEqual([
      { path: '/production/cut-orders/co-1/lays/lay-2/cancel', body: { version: 7, reason: 'The fabric ran out' }, key: 'key-1' },
      { path: '/production/cut-orders/co-1/tickets', body: { version: 8, layId: 'lay-2' }, key: 'key-2' },
      { path: '/production/cut-orders/co-2/tickets', body: { version: 3 }, key: 'key-3' },
    ])
  })

  it('every new word is there in Italian and English', () => {
    const keys = ['lays.newTicket', 'lays.cancel', 'cancelLay.title', 'cancelLay.body', 'cancelLay.go', 'held.lay.planned', 'held.lay.closed', 'held.lay.done', 'held.lay.last', 'held.ticket.notReleased', 'held.ticket.live', 'notice.layCancelled', 'notice.layCancelledCut', 'notice.ticketMade']
    for (const locale of ['en', 'it'] as const) {
      const words = messagesFor(locale, [ORDERS_NAMESPACE])[ORDERS_NAMESPACE]!
      for (const key of keys) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})
