import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// owr-s2-fl6 (full list row 9's named gap, the Owner's yes 2026-12-02; prototype rec.js:385 "Add a column…" on any office order it may
// edit, oplus.js:100-119 the window): the office DRAFT's lines have the customer's own columns. Session 2 PR 2: the door is in the grid's
// Columns window; the window, the port and the handlers stay the Sent lines' (owr-s2-fl2), for orders.manage.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-fl6 — "Add a column…" on the office DRAFT page (prototype rec.js:385)', () => {
  it('the grid\'s Columns window has "Add a column…" where the page gives the door; no door without it', () => {
    expect(read('../../../../lib/lines-grid/draft/DraftLinesGrid.tsx')).toMatch(/onAddColumn[=:][^\n]*actions\??\.onColumns/)
    expect(read('../../../../lib/lines-grid/view/ColumnsWindow.tsx')).toContain('onAddColumn ?')
  })

  it('the office page opens it on a DRAFT for orders.manage, through the Sent lines\' ONE window and port', () => {
    const host = read('./OfficeDraftPage.tsx')
    // ONE window and port for both (row 9's): the page mounts OwnColumnsWindow once.
    expect(host.match(/<OwnColumnsWindow/g)).toHaveLength(1)
    expect(host).toContain('onColumns')
  })
})
