import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { designScreen } from '../../../../../lib/order-lines/fixtures'
import { OrderLinesTable, type OrderLinesModel } from '../../../../../lib/order-lines/view/OrderLinesTable'
import { addLineOf } from '../../../../../lib/orders-sheet/rows'
import { CONFIRMED_ROW, DRAFT_ROW, SENT_ROW } from './fixtures'
import { addLinePageOf, sheetOrderOf } from './map'

/**
 * owb-of-wf3 — WALK FIX: "+" on a SENT order, as the design (the Owner 2026-11-30 06:11Z, "Follow the design"; prototype core.js:496
 * canEditOrder: the office adds a piece to a draft, a sent or a confirmed order; the portal to a draft and a sent one). The office's
 * Sent row draws an active "+" (orders.manage over it: the row's may.confirm, the server's right), which leads to the Sent order's
 * Lines tab; there the ONE lines table offers "Add a line" on a sent order (`sentAdds`) — the new line's Model saves it (owb-of-wf5:
 * and every saved line writes too, take-out included: walk-fix-wf5.vitest). The held "+" and its words ("Confirm the order first: then a piece is added on the order") went.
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

  // owr-s2-27b (words moved): a Sent order's Lines tab is the order page's face now (SentLines), a draft's the draft form — both write lines.
  // owr-s2-addline (pin moved, the lead's Q2; P sheet.js:127 → core.js:705): `&add=1` — the page opens its "Add a line" window once.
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

describe('the Sent order’s Lines tab: "Add a line" for the office (the ONE lines table’s sentAdds)', () => {
  const base = designScreen.cases[0]!.model
  const ACTS = { onCopy: () => undefined, onTakeOut: () => undefined, onAdd: () => undefined, onModel: () => undefined, onDropPending: () => undefined }
  const table = (over: Partial<OrderLinesModel>, locale: 'en' | 'it' = 'en') => render(createElement(OrderLinesTable, { model: { ...base, prices: null, ...over }, actions: ACTS }), locale)

  // owb-of-wf5 (moved: was '… the office’s words; the saved lines still read (no Copy, no Take out)'): the Owner 2026-11-30 "Follow the
  // design" (core.js:496 canEditOrder, rec.js mayOut) — the saved lines of a sent order write too and a line is taken out (never the
  // last: walk-fix-wf5); still no Copy; no mode line (the words "its lines read until you confirm it … You may add a line" are gone).
  it('a sent order with sentAdds (the office): "Add a line", no mode line; its saved lines are taken out, never copied', () => {
    const html = table({ mode: 'sent', door: 'office', sentAdds: true })
    expect(textOf(html)).toContain('Add a line')
    expect(html).not.toContain('fw-ol-mode')
    expect(textOf(html)).not.toContain('its lines read until you confirm it')
    expect(html).not.toContain('Copy line 1')
    expect(html).toContain('Take line 1 out')
    expect(table({ mode: 'sent', door: 'office', sentAdds: true }, 'it')).not.toContain('Puoi aggiungere una riga')
  })

  it('the new line’s row writes as a draft’s: its Model is a choice (not held) and it may be dropped; held for a reader who may not write', () => {
    const html = table({ mode: 'sent', door: 'office', sentAdds: true, pending: true })
    expect(textOf(html)).toContain('Choose the model…')
    expect(html).toContain('aria-label="Take the new line out"')
    const newRow = html.slice(html.indexOf('id="line-new"'))
    expect(newRow).toContain('<select')
    expect(newRow.slice(0, newRow.indexOf('</select>'))).not.toContain('disabled=""')
    const held = table({ mode: 'sent', door: 'office', sentAdds: true, pending: true, writeHeld: 'You read orders only.' })
    const heldRow = held.slice(held.indexOf('id="line-new"'))
    expect(heldRow.slice(0, heldRow.indexOf('</select>'))).toContain('disabled=""')
  })

  it('without sentAdds a sent order reads as before (the portal’s and an office reader’s): no "Add a line", the sent words', () => {
    const portal = table({ mode: 'sent' })
    expect(textOf(portal)).not.toContain('Add a line')
    expect(textOf(portal)).toContain('Sent to the factory: take it back to change the lines.')
    const office = table({ mode: 'sent', door: 'office' })
    expect(textOf(office)).not.toContain('Add a line')
    expect(textOf(office)).toContain('Sent by the customer: it reads until you confirm it or the customer takes it back.')
    // sentAdds means nothing outside a sent order: a confirmed or shipped order reads as before
    expect(textOf(table({ mode: 'shipped', sentAdds: true }))).not.toContain('Add a line')
  })

  // owr-s2-27b (pin moved, was "the shared draft page passes sentAdds only on a SENT request"): a SENT order's Lines tab is the order page's
  // face (SentLines: the ONE table grouped by kind + material, prototype rec.js linesTab); the shared draft page is a Draft's only.
  it('the hosts: the Sent order’s Lines tab (SentLines) passes sentAdds; the office page sets it with the server’s right; the draft page none', () => {
    const draftPage = read('../../../../../lib/order-draft/view/DraftPage.tsx')
    expect(draftPage).not.toContain('sentAdds')
    const sentLines = read('../../draft/view/SentLines.tsx')
    expect(sentLines).toContain('sentAdds: model.sentAdds, // owb-of-wf3 / wf5: Add a line, the cells, take-out (never the last line)')
    // owr-s2-addline (pin moved): no empty row any more — Add a line opens the page's window, held only for a reader.
    expect(sentLines).toContain('heldReason={model.writeHeld} onClick={() => actions?.onAdd?.()')
    const officePage = read('../../draft/OfficeDraftPage.tsx')
    expect(officePage).toContain("sentAdds: record?.request.status === 'SENT' && (office?.may.confirm ?? manages)")
    const officeView = read('../../draft/view/OfficeDraftView.tsx')
    expect(officeView).toContain('sentAdds: model.sentAdds === true')
    expect(officeView).toContain("record && record.request.status === 'SENT' ? (\n      <SentLines")
  })
})
