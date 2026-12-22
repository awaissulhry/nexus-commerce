import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { textOf } from '../../../../../lib/record-thread/parts/testing'
import { heldWhyOf, mayType, sheetRowsOf } from '../../../../../lib/orders-sheet/rows'
import { SENT_TEXT } from '../../../../../lib/orders-sheet/fixtures'
import { HELD_ROW, SENT_ROW } from './fixtures'
import { commitRouteOf } from './map'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { draftViewOf, headerDraftOf } from '../../../../../lib/order-draft/model'
import { DRAFT_NS } from '../../../../../lib/order-draft/words'
import { shownGridOf } from '../../../../../lib/lines-grid/draft/model'
import { DraftPage, type DraftPageModel } from '../../../../../lib/order-draft/view/DraftPage'
import { kindsRecord, TODAY } from '../../../../../portal/customer/neworder/design-data'

/**
 * owb-of-wf5 — WALK FIX: cell edits + take-out on a SENT office order, as the design (the Owner 2026-11-30, "Follow the design";
 * prototype core.js:496 canEditOrder — the office edits a draft, a sent or a confirmed order; sheet.js `can`: subject, wanted, product,
 * material, sizes, pieces; rec.js mayOut / oplus.js lineRemove: take-out on draft · sent, never the last line, no Copy, no "Put it
 * back"). The sheet: a SENT row the office may manage (the server's editLines DRAFT) types as a draft's — no "Confirm it first", no
 * lock mark. The order's Lines tab: the lines grid's `sentAdds` (the office's sent order) writes its saved lines too and takes
 * one out while more than one is left. The order page saves a sent order's subject and wanted day.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the Sent order for the office', () => {
  it('the words of the old rule are gone (en + it): "Confirm it first"', () => {
    for (const locale of ['en', 'it'] as const) {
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

// Session 2 PR 4 (pin moved, was "the office's SENT order never draws the draft page"): both statuses have the ONE page with THE grid; on a
// SENT order it has no field of the mail (they read in "The order as it was written" and Order facts, on Overview).
describe('the office order page of a SENT order: no dead head field anywhere', () => {
  const page = (status: 'DRAFT' | 'SENT') => {
    const record = kindsRecord({ request: { status, subject: 'Made-up race kit 2027', note: 'Made-up: two more for the mechanics' } })
    const model: DraftPageModel = { draft: draftViewOf(record), today: TODAY, header: headerDraftOf(record.request), headerErrors: {}, save: { kind: 'idle' }, writeHeld: null, problem: null, stale: false, notice: null, offlineSince: null, styles: [], uploads: [], keys: [], letter: true }
    return renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DRAFT_NS, 'ds-words']) }, createElement(DraftPage, { model, grid: shownGridOf(record.request) })))
  }

  it('a SENT order has no field of the mail', () => {
    const html = page('SENT')
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('value="BA-PO-4521"')
    expect(textOf(html)).not.toContain('Deliver to (the whole order)')
  })

  it('the draft page’s read face is gone: no sentHead, no KeyValue, no noteReadOnly', () => {
    const draftPage = read('../../../../../lib/order-draft/view/DraftPage.tsx')
    expect(draftPage).not.toContain('sentHead')
    expect(draftPage).not.toContain('KeyValue')
    expect(draftPage).not.toContain('noteReadOnly')
  })

  it('a DRAFT keeps its fields', () => {
    const html = page('DRAFT')
    expect(html).toContain('<textarea')
    expect(html).toContain('value="BA-PO-4521"')
    expect(textOf(html)).toContain('Deliver to (the whole order)')
  })
})
