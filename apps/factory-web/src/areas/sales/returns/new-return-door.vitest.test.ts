import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BLANK_RETURN } from './model'
import { newReturnDraftOf, returnableQueryOf } from './use-new-return'

/**
 * F-OS-303 (order SHIPMENTS tab; 13-backend §7, B-OS-005; 18-lead-settles L8) — New return, extracted from ReturnsPage: blank on
 * Returns' page; a seed gives one customer and order and, from a shipment, that shipment's lines only (the return itself records no
 * shipment). owr-s2-33 (W-14f): the order's Shipments tab no longer opens this big form — it opens the design's ONE "Log a complaint or
 * a return" window (record/claim, through the same POST /sales/returns); Returns' own page keeps this form. Made-up data only.
 */

const party = { id: 'party-a', code: 'SEED-C1', legalName: 'Seed Customer One', tradeName: null }

describe('the window\'s first draft and what it offers', () => {
  it('blank on Returns\' page; the seed\'s customer and order from the tab', () => {
    expect(newReturnDraftOf()).toBe(BLANK_RETURN)
    expect(newReturnDraftOf({ party, salesOrderId: 'so-2', shipmentId: 'sh-12' })).toEqual({ ...BLANK_RETURN, partyId: 'party-a', salesOrderId: 'so-2' })
    expect(newReturnDraftOf({ party })).toEqual({ ...BLANK_RETURN, partyId: 'party-a', salesOrderId: '' })
  })

  it('L8: from a shipment\'s row the returnable read asks that shipment\'s lines (B-OS-005); else the customer\'s', () => {
    expect(returnableQueryOf('co-1', 'party-a', 'sh-12')).toEqual({ companyId: 'co-1', partyId: 'party-a', shipmentId: 'sh-12' })
    expect(returnableQueryOf('co-1', 'party-a', null)).toEqual({ companyId: 'co-1', partyId: 'party-a' })
  })
})

describe('one window, one state: ReturnsPage uses the hook (extracted, never copied); the order page opens the ONE claim window', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  it('ReturnsPage keeps no New return state of its own; the order\'s tab no longer mounts this form (owr-s2-33)', () => {
    const page = source('./ReturnsPage.tsx')
    expect(page).toContain('useNewReturn({ api, companyId, today,')
    expect(page).not.toMatch(/setNewReturn|createReturn\(|listReturnable\(/)
    expect(source('./use-new-return.ts')).toContain('listReturnable(api, returnableQueryOf(companyId, partyId, shipmentId))')
    const tab = source('../orders/record/use-shipments-acts.ts')
    expect(tab).not.toContain('NewReturnDoor')
    expect(tab).toContain('createElement(OfficeClaimDoor, {')
  })
})
