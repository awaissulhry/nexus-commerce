import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ADD_TERM, draftAddDoorOf, withoutAddTerm } from './add-door'
import { ADD_TERM as ORDER_ADD_TERM, withoutAddTerm as orderWithout } from '../../areas/sales/orders/record/lines-add-door'

const SRC = join(__dirname, '..', '..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')

// owr-s2-fl1 (full list row 1, the Owner's yes 2026-12-02): S4's `add=1` door on the draft pages (prototype sheet.js:127, core.js:496).
describe('owr-s2-fl1 row 1 — the draft pages\' add=1 door', () => {
  it('open only when asked with 1, read, and this person\'s own Add is live; drop anything else; wait while reading', () => {
    expect(draftAddDoorOf(null, 'read', true)).toBeNull()
    expect(draftAddDoorOf('1', 'reading', true)).toBeNull()
    expect(draftAddDoorOf('1', 'read', true)).toBe('open')
    expect(draftAddDoorOf('1', 'read', false)).toBe('drop')
    expect(draftAddDoorOf('1', 'failed', true)).toBe('drop')
    expect(draftAddDoorOf('yes', 'read', true)).toBe('drop')
  })

  it('ONE term and ONE address clean-up with the order page\'s ?tab=lines&add=1 (owr-s2-27)', () => {
    expect(ADD_TERM).toBe('add')
    expect(ORDER_ADD_TERM).toBe(ADD_TERM)
    expect(orderWithout).toBe(withoutAddTerm)
    expect(withoutAddTerm('/w/SCA/sales/orders/new?draft=r-1&add=1#lines')).toBe('/w/SCA/sales/orders/new?draft=r-1#lines')
    expect(withoutAddTerm('/p/x/orders/new?add=1&draft=r-2')).toBe('/p/x/orders/new?draft=r-2')
  })

  it('the office page: the next line once — a DRAFT for orders.manage, a SENT order for the confirm right (as sentAdds)', () => {
    const page = read('areas/sales/orders/draft/OfficeDraftPage.tsx')
    expect(page).toContain("status === 'DRAFT' ? manages : status === 'SENT' ? (office?.may.confirm ?? manages) : false")
    expect(page).toContain("if (door === 'open') goToNew()") // Session 2 PR 4: the grid's first empty row
    expect(page).toContain('&tab=lines` : withoutAddTerm(window.location.href), { scroll: false })') // on Lines, where the grid stands
    // the same right as the SENT lines' own Add (never a wider one)
    expect(page).toContain("sentAdds: record?.request.status === 'SENT' && (office?.may.confirm ?? manages)")
  })

  it('the portal page: the product picker once — a DRAFT for a draft keeper, never in a preview', () => {
    const page = read('portal/customer/neworder/NewOrderPage.tsx')
    expect(page).toContain("!!record && record.request.status === 'DRAFT' && allowed && !preview")
    expect(page).toContain("if (door === 'open') openPicker([])")
    expect(page).toContain('router.replace(withoutAddTerm(window.location.href), { scroll: false })')
    expect(page).toContain("const allowed = frame.kinds.includes('CUSTOMER') && can('portal.orderDrafts.edit')")
  })
})
