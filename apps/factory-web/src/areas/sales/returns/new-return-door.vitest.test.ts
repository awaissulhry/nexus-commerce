import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * F-OS-303 (order SHIPMENTS tab; 13-backend §7, B-OS-005; 18-lead-settles L8) — New return, extracted from ReturnsPage: blank on
 * Returns' page; a seed gives one customer and order and, from a shipment, that shipment's lines only (the return itself records no
 * shipment). owr-s2-33 (W-14f): the order's Shipments tab no longer opens this big form — it opens the design's ONE "Log a complaint or
 * a return" window (record/claim, through the same POST /sales/returns); Returns' own page keeps this form. owr-s2-34 (pins moved:
 * nothing unused may stay): no opener passes a seed, so the seed (customer, order, a shipment's lines) and its shipment query went —
 * the page's blank `open()` stays. Made-up data only.
 */

describe('owr-s2-34: the window starts blank — no seed, no shipment query (no opener passes one since owr-s2-33)', () => {
  it('open() takes nothing; the first draft is the blank one; the returnable read asks the picked customer\'s lines', () => {
    const hook = readFileSync(new URL('./use-new-return.ts', import.meta.url), 'utf8')
    expect(hook).toContain('open: () => void')
    expect(hook).toContain('setNewReturn({ draft: BLANK_RETURN, customers,')
    expect(hook).toContain('listReturnable(api, { companyId, partyId })')
    expect(hook).not.toMatch(/NewReturnSeed|newReturnDraftOf|returnableQueryOf|setShipmentId|seed\?|PartyOption/)
  })
})

describe('one window, one state: ReturnsPage uses the hook (extracted, never copied); the order page opens the ONE claim window', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  it('ReturnsPage keeps no New return state of its own; the order\'s tab no longer mounts this form (owr-s2-33)', () => {
    const page = source('./ReturnsPage.tsx')
    expect(page).toContain('useNewReturn({ api, companyId, today,')
    expect(page).not.toMatch(/setNewReturn|createReturn\(|listReturnable\(/)
    expect(source('./use-new-return.ts')).toContain('listReturnable(api, { companyId, partyId })')
    const tab = source('../orders/record/use-shipments-acts.ts')
    expect(tab).not.toContain('NewReturnDoor')
    expect(tab).toContain('createElement(OfficeClaimDoor, {')
  })
})
