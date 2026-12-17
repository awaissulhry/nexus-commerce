import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../../../../lib/i18n/messages'
import { addLineOf } from '../../../../../lib/orders-sheet/rows'
import { CONFIRMED_ROW, DRAFT_ROW, SENT_ROW } from './fixtures'
import { addLinePageOf, sheetOrderOf } from './map'

/**
 * owb-of-wf3 — WALK FIX: "+" on a SENT order, as the design (the Owner 2026-11-30 06:11Z, "Follow the design"; prototype core.js:496
 * canEditOrder: the office adds a piece to a draft, a sent or a confirmed order; the portal to a draft and a sent one). The office's
 * Sent row draws an active "+" (orders.manage over it: the row's may.confirm, the server's right), which leads to the Sent order's
 * Lines tab; there the lines grid writes on a sent order (`sentAdds`: draft/sent-lines.vitest). The held "+" and its words ("Confirm the order first: then a piece is added on the order") went.
 * The portal keeps its own "+" (its draft only: the customer's server path takes no line on a sent order).
 */

const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
const PREFIX = '/w/demo'
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the office Sent row: an active "+" that leads to its Lines tab', () => {
  it('"+" on a Sent order the office may confirm (orders.manage over it); none without that right; the portal’s Sent order keeps none', () => {
    const sent = sheetOrderOf(SENT_ROW, PREFIX, t)
    expect(sent.life).toBe('SENT')
    expect(addLineOf(sent, 'office')).toBe('go')
    expect(addLineOf({ ...sent, may: { ...sent.may, confirm: false } }, 'office')).toBeNull()
    expect(addLineOf(sent, 'portal')).toBeNull()
    // the others as before (owb-of-wf2): a draft and a confirmed order it may change
    expect(addLineOf(sheetOrderOf(DRAFT_ROW, PREFIX, t), 'office')).toBe('go')
    expect(addLineOf(sheetOrderOf(CONFIRMED_ROW, PREFIX, t), 'office')).toBe('go')
  })

  // `&add=1` — the page goes once to the grid's first empty row, where the next line is typed.
  it('a Sent order’s and a draft’s "+" open their Lines tab (where its lines are written, not the Overview that reads); a confirmed order its Lines tab', () => {
    expect(addLinePageOf(PREFIX, SENT_ROW)).toBe('/w/demo/sales/orders/new?draft=req-sent&tab=lines&add=1')
    expect(addLinePageOf(PREFIX, DRAFT_ROW)).toBe('/w/demo/sales/orders/new?draft=req-draft&tab=lines&add=1')
    expect(addLinePageOf(PREFIX, CONFIRMED_ROW)).toBe('/w/demo/sales/orders/order-1?tab=lines&add=1')
  })

  it('the held "+" and its words are gone (en + it); the part draws no held "+" any more', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = JSON.parse(read(`../../../../../../messages/${locale}/orders-sheet.json`)) as { part: Record<string, unknown> }
      expect(words.part['addLineAfterConfirm'], locale).toBeUndefined()
      expect(typeof words.part['addLine'], locale).toBe('string')
    }
    const cells = read('../../../../../lib/orders-sheet/view/SheetCells.tsx')
    expect(cells).not.toContain("addLine === 'held'")
    expect(cells).not.toContain('addLineAfterConfirm')
  })
})

describe('the Sent order’s Lines tab for the office (what the grid does there: draft/sent-lines.vitest)', () => {
  // Session 2 PR 4 (pin moved, was the Sent order's own table): a SENT order's lines stand on THE grid, through the page a draft has too.
  it('the hosts: the office page sets sentAdds with the server’s right; the shared page hands it to the lines', () => {
    expect(read('../../../../../lib/order-draft/view/DraftPage.tsx')).toContain('sentAdds: model.sentAdds === true')
    const officePage = read('../../draft/OfficeDraftPage.tsx')
    expect(officePage).toContain("sentAdds: record?.request.status === 'SENT' && (office?.may.confirm ?? manages)")
    const officeView = read('../../draft/view/OfficeDraftView.tsx')
    expect(officeView).toContain('sentAdds: model.sentAdds === true')
  })
})
