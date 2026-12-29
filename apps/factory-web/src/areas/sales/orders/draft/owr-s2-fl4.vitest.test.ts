import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { restrictPlanOf } from '../list/office-sheet/map'
import { CONFIRMED_ROW, DRAFT_ROW, PRODUCTION_ROW, SENT_ROW, readRow } from '../list/office-sheet/fixtures'

const SRC = join(__dirname, '..', '..', '..', '..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')

// owr-s2-fl4 — the full list's row 10 (the Owner's yes 2026-12-02): "Restrict on the floor" on a Draft or Sent order (prototype rec.js:117-118,
// :81; sheet.js:152 / core.js:645 the bulk act, any stage), carried at Confirm.
describe('owr-s2-fl4 row 10 — Restrict on the floor of a Draft / Sent order', () => {
  it('the Order facts head offers the order\'s ONE door; On the floor says the restriction (never "the department sees it" when restricted)', () => {
    const card = read('areas/sales/orders/draft/view/DraftOverview.tsx')
    expect(card).toContain('{restrict?.may ? <RestrictDoor restricted={restrict.now !== null} busy={restrict.busy} onRestrict={restrict.onRestrict} /> : null}')
    expect(card).toContain("<Lock size={12} aria-hidden /> {f('floor.restricted')}")
  })

  it('the page: a DRAFT for orders.manage, a SENT order for the confirm right; the request\'s own route, then the office read again', () => {
    const page = read('areas/sales/orders/draft/OfficeDraftPage.tsx')
    expect(page).toContain("may: record.request.status === 'DRAFT' ? manages : record.request.status === 'SENT' ? (office.may.confirm ?? manages) : false")
    expect(page).toContain('restrictRequest(api, current.request.id, { version, restricted }, key)')
    expect(read('areas/sales/orders/draft/api.ts')).toContain('`/sales/order-requests/${encodeURIComponent(id)}/restrict`')
  })

  it('the bulk act takes Draft and Sent requests too, never one already restricted, withdrawn or decided; each by its own route', () => {
    const restricted = readRow({ id: 'order-r', restricted: true })
    const accepted = readRow({ kind: 'REQUEST', id: 'req-acc', life: 'CONFIRMED' })
    const rows = [DRAFT_ROW, SENT_ROW, CONFIRMED_ROW, PRODUCTION_ROW, restricted, accepted]
    const plan = restrictPlanOf(rows, rows.map((row) => `${row.kind}:${row.id}`))
    expect(plan.go.map((row) => row.id)).toEqual([DRAFT_ROW.id, SENT_ROW.id, CONFIRMED_ROW.id, PRODUCTION_ROW.id])
    expect(plan.other).toBe(2)
    const hook = read('areas/sales/orders/list/office-sheet/use-office-sheet.ts')
    expect(hook).toMatch(/row\.kind === 'ORDER'\s*\? await restrictOrder\(api, row\.id, \{ version, restricted \}, key\)[^]*?: await restrictRequest\(api, row\.id, \{ version, restricted \}, key\)/)
    expect(hook).toContain('await restrictAll(plan.go, (row) => set(row, row.version, true))')
  })
})
