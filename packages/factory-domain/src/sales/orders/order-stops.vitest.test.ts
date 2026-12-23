import { describe, expect, it } from 'vitest'
import { planStopIssues } from '../../core/overrides'
import { NOBODY_PASSES, ORDER_PASSABLE, ORDER_STOP_CODES, ORDER_STOP_RIGHTS, ORDER_STOP_WORDS, orderStopCheck } from './order-stops'

// owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A15–A18, A11's address; the override kit).
describe('the order stops a person passes with a reason', () => {
  it('each stop has the right of the one who may lift it, and the order command passes them all', () => {
    expect(ORDER_STOP_RIGHTS).toEqual({ PARTY_BLOCKED: 'parties.block', PARTY_ARCHIVED: 'parties.manage', ACCOUNT_ON_HOLD: 'parties.hold', PO_NUMBER_REQUIRED: 'orders.manage', ADDRESS_LATER: 'orders.manage', INVOICE_ADDRESS_LATER: 'orders.manage', ADDRESSES_LATER: 'orders.manage', SIZES_TO_FOLLOW: 'orders.manage' /* owr-s2-ov2b */ })
    expect([...ORDER_PASSABLE]).toEqual([...ORDER_STOP_CODES])
  })
  it('a stop is override/<CODE> for who holds its right, check/<CODE> for anyone else; a reason drops a passable one only', () => {
    const words = ORDER_STOP_WORDS.party('Rossi Srl', 'BLOCKED')
    expect(words).toBe('Rossi Srl is blocked: no order is taken from it until it is active again.')
    const may = (code: string) => code === 'PARTY_BLOCKED'
    const checks = [orderStopCheck('PARTY_BLOCKED', words, may), orderStopCheck('ACCOUNT_ON_HOLD', 'R1 is on hold.', may)]
    expect(planStopIssues(checks, null)).toEqual([
      { path: 'override/PARTY_BLOCKED', message: words },
      { path: 'check/ACCOUNT_ON_HOLD', message: 'R1 is on hold.' },
    ])
    expect(planStopIssues(checks, { reason: 'Paid in cash today', codes: ['PARTY_BLOCKED', 'ACCOUNT_ON_HOLD'] })).toEqual([{ path: 'check/ACCOUNT_ON_HOLD', message: 'R1 is on hold.' }])
    expect(orderStopCheck('ADDRESS_LATER', ORDER_STOP_WORDS.addressLater, NOBODY_PASSES).overridable).toBe(false)
  })
  it('says what going on does: an archived customer is made active again; the shipment and the invoice ask again', () => {
    expect(ORDER_STOP_WORDS.party('Rossi Srl', 'ARCHIVED')).toBe('Rossi Srl is archived: no order is taken from it until it is active again. Going on makes it active again.')
    expect(ORDER_STOP_WORDS.shipToFollows).toBe("The order's delivery address is still to follow: choose one of the customer's addresses.")
    expect(ORDER_STOP_WORDS.poToFollow('SO-7')).toBe("Order SO-7: the customer's order number is still to follow.")
  })
})
