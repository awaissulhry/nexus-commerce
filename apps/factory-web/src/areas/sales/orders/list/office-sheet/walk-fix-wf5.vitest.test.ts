import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { designScreen } from '../../../../../lib/order-lines/fixtures'
import { OrderLinesTable, type OrderLinesModel } from '../../../../../lib/order-lines/view/OrderLinesTable'
import { heldWhyOf, mayType, sheetRowsOf } from '../../../../../lib/orders-sheet/rows'
import { SENT_TEXT } from '../../../../../lib/orders-sheet/fixtures'
import { HELD_ROW, SENT_ROW } from './fixtures'
import { commitRouteOf } from './map'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { draftViewOf, headerDraftOf } from '../../../../../lib/order-draft/model'
import { DRAFT_NS } from '../../../../../lib/order-draft/words'
import { DraftPage, type DraftPageModel } from '../../../../../lib/order-draft/view/DraftPage'
import { kindsRecord, TODAY } from '../../../../../portal/customer/neworder/design-data'

/**
 * owb-of-wf5 — WALK FIX: cell edits + take-out on a SENT office order, as the design (the Owner 2026-11-30, "Follow the design";
 * prototype core.js:496 canEditOrder — the office edits a draft, a sent or a confirmed order; sheet.js `can`: subject, wanted, product,
 * material, sizes, pieces; rec.js mayOut / oplus.js lineRemove: take-out on draft · sent, never the last line, no Copy, no "Put it
 * back"). The sheet: a SENT row the office may manage (the server's editLines DRAFT) types as a draft's — no "Confirm it first", no
 * lock mark. The order's Lines tab: the ONE lines table's `sentAdds` (the office's sent order) writes its saved lines too and takes
 * one out while more than one is left. The order page saves a sent order's subject and wanted day.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const base = designScreen.cases[0]!.model
const ACTS = { onCopy: () => undefined, onTakeOut: () => undefined, onAdd: () => undefined, onModel: () => undefined, onMaterial: () => undefined, onPieces: () => undefined, onSizes: () => undefined, onPutBack: () => undefined, onDropPending: () => undefined }
const table = (over: Partial<OrderLinesModel>, locale: 'en' | 'it' = 'en') => render(createElement(OrderLinesTable, { model: { ...base, prices: null, ...over }, actions: ACTS }), locale)
/** The html of one saved line's row (by its id), up to the next row. */
const rowHtml = (html: string, id: string) => {
  const from = html.indexOf(`id="line-${id}"`)
  const next = html.indexOf('id="line-', from + 10)
  return html.slice(from, next === -1 ? undefined : next)
}

describe('the Sent order’s Lines tab for the office: its saved lines write and are taken out (the lines table’s sentAdds)', () => {
  it('each saved line writes as a draft’s: its Model and Material are choices (not held), its Sizes a field; Take out on each line', () => {
    const html = table({ mode: 'sent', door: 'office', sentAdds: true })
    const first = rowHtml(html, 'l-1')
    expect(first).toContain('aria-label="The model of line 1"')
    expect(first.slice(0, first.indexOf('</select>'))).not.toContain('disabled=""')
    expect(first).toContain('is-field')
    expect(first).toContain('aria-label="Take line 1 out"')
    for (const seq of [1, 2, 3]) expect(html).toContain(`aria-label="Take line ${seq} out"`)
  })

  it('never the last line: one line left has no Take out; never a Copy; never "Put it back" on a sent order', () => {
    const one = table({ mode: 'sent', door: 'office', sentAdds: true, rows: base.rows.slice(0, 1) })
    expect(one).not.toContain('Take line 1 out')
    expect(one).not.toContain('Copy line 1')
    const removed = table({ mode: 'sent', door: 'office', sentAdds: true, removed: [{ id: 'l-9', seq: 4, words: 'Made-up track gloves', removedAt: '2026-11-28T09:00:00Z' }] })
    expect(textOf(removed)).not.toContain('Put it back')
    expect(removed).not.toContain('Copy line 1')
    // the draft keeps its Copy, its take-out of the last line and its "Put it back" (unchanged)
    const draft = table({ mode: 'draft', removed: [{ id: 'l-9', seq: 4, words: 'Made-up track gloves', removedAt: '2026-11-28T09:00:00Z' }] })
    expect(draft).toContain('Copy line 1')
    expect(textOf(draft)).toContain('Put it back')
    expect(table({ mode: 'draft', rows: base.rows.slice(0, 1) })).toContain('Take line 1 out')
  })

  it('the customer’s own price stays frozen on a sent order the office writes (the money wall): no field in Your price', () => {
    const html = table({ mode: 'sent', door: 'office', sentAdds: true, prices: { ...base.prices!, edit: true } })
    expect(rowHtml(html, 'l-1')).not.toContain('inputMode="decimal"')
    expect(table({ mode: 'draft', prices: { ...base.prices!, edit: true } })).toContain('inputMode="decimal"')
  })

  it('a writer held (offline, a preview) holds the saved lines too; without sentAdds a sent order reads as before', () => {
    const held = table({ mode: 'sent', door: 'office', sentAdds: true, writeHeld: 'Made-up: you are offline.' })
    const first = rowHtml(held, 'l-1')
    expect(first.slice(0, first.indexOf('</select>'))).toContain('disabled=""')
    const reader = table({ mode: 'sent', door: 'office' })
    expect(rowHtml(reader, 'l-1')).not.toContain('aria-label="The model of line 1"')
    expect(reader).not.toContain('Take line 1 out')
    expect(textOf(reader)).toContain('Sent by the customer: it reads until you confirm it or the customer takes it back.')
  })

  it('the words of the old rule are gone (en + it): the sent-adds mode line, "Confirm it first"', () => {
    for (const locale of ['en', 'it'] as const) {
      const lines = JSON.parse(read(`../../../../../../messages/${locale}/order-lines.json`)) as { office: { mode: Record<string, unknown> } }
      expect(lines.office.mode['sentAdds'], locale).toBeUndefined()
      const sheet = JSON.parse(read(`../../../../../../messages/${locale}/orders-sheet.json`)) as { part: { held: Record<string, unknown> }; office: { refused: Record<string, unknown> } }
      expect(sheet.part.held['confirmFirst'], locale).toBeUndefined()
      expect(sheet.office.refused['confirmFirst'], locale).toBeUndefined()
      expect(typeof sheet.part.held['readOnly'], locale).toBe('string')
    }
    expect(read('../../../../../lib/orders-sheet/view/SheetCells.tsx')).not.toContain('confirmFirst')
  })
})

describe('the office sheet: a SENT row types as a draft’s with the right (no lock mark, no "Confirm it first")', () => {
  it('cells: typeable with editLines DRAFT; read only (the tip "readOnly") without it', () => {
    const managed = sheetRowsOf([{ ...SENT_TEXT, may: { ...SENT_TEXT.may, editLines: 'DRAFT' as const } }], new Set(), true)
    const line = managed.find((row) => row.key === 'REQUEST:r2/L1')!
    expect(mayType(line, 'sizes', 'office', true)).toBe(true)
    expect(heldWhyOf(line, 'sizes', 'office')).toBeNull()
    const reader = sheetRowsOf([SENT_TEXT], new Set(), true).find((row) => row.key === 'REQUEST:r2/L1')!
    expect(heldWhyOf(reader, 'sizes', 'office')).toBe('readOnly')
  })

  it('a typed cell goes to the draft routes of the sent request (the server’s SENT branches)', () => {
    const managed = { ...SENT_ROW, may: { ...SENT_ROW.may, editLines: 'DRAFT' as const } }
    expect(commitRouteOf(managed, null, 'wanted', '')).toEqual({ kind: 'header', requestId: 'req-sent', body: { requestedDate: null } })
    expect(commitRouteOf(managed, managed.lines[0]!, 'pieces', '9')).toEqual({ kind: 'refused', why: 'cataloguePieces' })
    const custom = { ...HELD_ROW, may: { ...HELD_ROW.may, editLines: 'DRAFT' as const } }
    expect(commitRouteOf(custom, custom.lines[1]!, 'what', 'Made-up gloves, long cuff')).toEqual({ kind: 'customLine', requestId: 'req-held', lineId: 'line-2', body: { description: 'Made-up gloves, long cuff' } })
  })
})

// owr-s2-27b (pin moved, was "the office order page saves a SENT order's subject and wanted day only"): the lead's decision (a), 2026-11-30 —
// a SENT order's page draws no head field (its Lines tab is the order page's face, its header reads on Overview), so the page saves no head
// of a sent order; its subject and wanted day are typed in the orders sheet's cells (the design's `can`: commitRouteOf above).
describe('the hosts', () => {
  it('the office order page saves the head of a DRAFT only (a SENT order’s subject and wanted day: the sheet’s cells)', () => {
    const officePage = read('../../draft/OfficeDraftPage.tsx')
    expect(officePage).not.toContain('SENT_HEAD')
    expect(officePage).not.toContain('sentHead')
    expect(officePage).toContain("if (current.request.status !== 'DRAFT') return Promise.resolve(true)\n      const fields: HeaderField[] = field ? [field] : HEADER_FIELDS")
  })
})

// owr-s2-27b (pin moved, was "the head fields its server does not save read, never a dead field" — owb-of-wf5's read face on the draft
// page): the office's SENT order never draws the draft page now. Its Lines tab is SentLines (no field at all: draft/owr-s2-27b.vitest);
// its message and files read in "The order as it was written", their PO and the delivery address in Order facts (Overview). The draft
// page keeps every field for a Draft (both doors) and the portal, and its read face went with its only user (nothing unused may stay).
describe('the office order page of a SENT order: no dead head field anywhere — the draft page is a Draft’s and the portal’s', () => {
  const page = (door: 'office' | 'portal', status: 'SENT' | 'DRAFT') => {
    const record = kindsRecord({ request: { status, subject: 'Made-up race kit 2027', note: 'Made-up: two more for the mechanics' } })
    const model: DraftPageModel = { draft: draftViewOf(record), today: TODAY, header: headerDraftOf(record.request), headerErrors: {}, save: { kind: 'idle' }, writeHeld: null, addAddressHeld: null, problem: null, stale: false, notice: null, offlineSince: null, pending: false, styles: [], saving: [], uploads: [], keys: [] }
    return renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DRAFT_NS, 'ds-words']) }, createElement(DraftPage, { kind: door, model })))
  }

  it('the office’s SENT order draws SentLines on its Lines tab (and on a design case), never the draft page', () => {
    const view = read('../../draft/view/OfficeDraftView.tsx')
    expect(view).toContain("record && record.request.status === 'SENT' ? (\n      <SentLines")
    expect(view).toContain("{tab === 'lines' ? (\n        linesBody\n")
    expect(view).toContain('  ) : (\n    linesBody\n  )')
  })

  it('the draft page’s read face is gone: no sentHead, no KeyValue, no noteReadOnly', () => {
    const draftPage = read('../../../../../lib/order-draft/view/DraftPage.tsx')
    expect(draftPage).not.toContain('sentHead')
    expect(draftPage).not.toContain('KeyValue')
    expect(read('../../../../../lib/order-draft/view/OrderMail.tsx')).not.toContain('noteReadOnly')
  })

  it('a DRAFT (the office) and the portal keep their fields', () => {
    for (const html of [page('office', 'DRAFT'), page('portal', 'SENT'), page('portal', 'DRAFT')]) {
      expect(html).toContain('<textarea')
      expect(html).toContain('value="BA-PO-4521"')
      expect(textOf(html)).toContain('Add a new address')
    }
  })
})
