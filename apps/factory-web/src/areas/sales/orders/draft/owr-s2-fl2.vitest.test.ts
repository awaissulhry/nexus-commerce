import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { requestBandSchema } from '../record/band/api'
import { designIsOn } from '../record/band/model'

const SRC = join(__dirname, '..', '..', '..', '..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')

// owr-s2-fl2 — the full list's rows 7, 9 and 11 (the Owner's yes 2026-12-02, design/full-list-2026-12-02/plan.md).
describe('owr-s2-fl2 row 7 — "Give the graphics to the designer" on a Draft or Sent order (prototype rec.js:104 `!o.design`)', () => {
  it('the band reads withDesigner (absent in an older read)', () => {
    const base = { id: 'r', version: 1, number: null, subject: null, party: { id: 'p', code: 'C', name: 'N' }, life: 'SENT', picture: null, open: { count: 0, confirmHeld: false, lines: [] }, may: { confirm: true, picture: true } }
    expect(requestBandSchema.parse({ ...base, withDesigner: true }).withDesigner).toBe(true)
    expect(requestBandSchema.parse(base).withDesigner).toBeUndefined()
  })

  it('the People card offers the door only while the customer\'s designer does not follow it (never on an unread band)', () => {
    const card = read('areas/sales/orders/draft/view/DraftOverview.tsx')
    expect(card).toContain('designer={withDesigner === false')
    expect(card).not.toContain('designer={false}')
    expect(read('areas/sales/orders/draft/view/OfficeDraftView.tsx')).toContain('{ withDesigner: designIsOn(model.band.withDesigner, model.design?.state) }')
  })

  it('nor once the design is with the customer, answered or approved: the confirmed order’s rule', () => {
    for (const state of ['WAITS', 'APPROVED', 'CHANGE', 'BACK', 'BEFORE', 'HELP'] as const) expect(designIsOn(false, state)).toBe(true)
    expect(designIsOn(true, null)).toBe(true)
    expect(designIsOn(false, null)).toBe(false)
    expect(designIsOn(false, undefined)).toBe(false)
  })
})

describe('owr-s2-fl2 row 9 — "Add a column…" on a Sent order\'s lines (prototype rec.js:385, oplus.js:100-119)', () => {
  const page = read('areas/sales/orders/draft/OfficeDraftPage.tsx')

  it('the door is the grid\'s Columns window, on a Sent order as on a draft (the same handler)', () => {
    expect(page.match(/onColumns: \(\) =>/g)).toHaveLength(1)
    expect(read('lib/lines-grid/draft/DraftLinesGrid.tsx')).toMatch(/onAddColumn[=:][^\n]*actions\??\.onColumns/)
  })

  it('the portal page\'s ONE window and port, the office door naming the customer; a value goes with its row (the grid\'s batch write)', () => {
    expect(page).toContain("ownColumnsPort(api, 'office', partyId)")
    expect(page).toContain("door: 'office', columns: ownWin.columns")
    expect(page).toContain("ownPort.useOnRequest(current.request.id, { version, columnIds: ids, ...(dropValues ? { dropValues: true } : {}) }, recordSchema, key)")
    expect(page).not.toContain('putValue')
  })
})

describe('owr-s2-fl2 row 11 — a portal complaint without a required piece (prototype ship.js:193)', () => {
  const page = read('portal/customer/orders/OrderPage.tsx')

  it('only a RETURN needs its piece; a COMPLAINT with no piece names its order', () => {
    expect(page).toContain("if (state.kind === 'RETURN' && !claimPieceOf(state)) return pageT('claim.held.piece')")
    expect(page).toContain('...(item ? { salesOrderLineId: item.salesOrderLineId, size: item.size } : { salesOrderId: record.order.id })')
    expect(read('portal/customer/returns/api.ts')).toContain('salesOrderId?: string | null')
  })
})
