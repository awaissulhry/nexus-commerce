import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { recordSchema, type DraftRecord } from '../../../lib/order-draft/schema'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderWords, PREFIX } from './design-data'
import { draftOf } from './request/fixtures'
import { requestDeliveryOf, requestFilesReadOf, requestFilesSideOf, requestLinesOf, requestMaterialsOf, requestPriceToSet, requestStepsOf, requestWaitingLinesOf, requestWaitRowsOf } from './request-look'
import { requestFrameOf } from './request-record'
import { RequestFiles, RequestOverview, type RequestLook } from './view/RequestTabs'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/**
 * owr-s1-p4 (FINISH PORTAL H5 + H6 on a Draft / Sent order; P/rec.js:517 + 521 `ptext`, P/files.js:25-31 `waits`; the share level asked by
 * owr-portal-fb): "N lines still wait for a mockup or the sizes", "The factory still sets a price" (a Sent order, a price holder), Files ›
 * Waiting for files with each line that waits ("no mockup yet", "sizes come later", "Attach a mockup" on a draft), and no "Progress by
 * line" at the share level Status. Made-up data only.
 */

const LINE_1 = '00000000-0000-7000-8000-000000000751'
const frameOf = (record: DraftRecord) => requestFrameOf(record, { orderName: 'Your order', locale: 'en' }, { mayOrder: true, mayDraft: true, preview: false })
const withSizesLater = (record: DraftRecord): DraftRecord => ({ ...record, request: { ...record.request, stillOpen: { items: [{ kind: 'SIZING', lineId: LINE_1, seq: 1, topic: null, state: 'NOT_DECIDED', confirmNeeds: true }], openCount: 1, confirmHeld: false } } })

function lookOf(record: DraftRecord, over: Partial<RequestLook> = {}): RequestLook {
  const words = orderWords('en')
  const frame = frameOf(record)
  const lines = requestLinesOf(record, 'en')
  const side = requestFilesSideOf({ asks: [], mayAsk: true }, frame.status === 'DRAFT')
  const waitingLines = requestWaitingLinesOf(record, lines)
  return {
    lines,
    steps: requestStepsOf(frame.status, frame.pieces, words),
    waiting: requestWaitRowsOf({ status: frame.status, asks: [], filesHref: `${PREFIX}/orders/requests/r?tab=files`, waitingLines: waitingLines.length }, words),
    materials: requestMaterialsOf(lines, 'Not decided yet'),
    delivery: requestDeliveryOf(record),
    currency: 'EUR',
    remake: null,
    agreedHref: null,
    pricesHref: null,
    held: null,
    waitingLines,
    files: { read: requestFilesReadOf(record, frame.name, (key) => (key === 'ORDER' ? 'Your order' : 'Lines & mockups')), asks: [], acts: { window: null, zipping: false, said: null, held: null, may: { add: side.may?.add === true, zip: false, ask: true } }, viewer: null, picture: false },
    ...over,
  } as RequestLook
}

describe('H5 + H6 on a Draft / Sent order: the lines that wait', () => {
  it('a line with no mockup of its own (no LOGO, no picture) waits for one; a line whose sizes are not decided waits for them', () => {
    const record = draftOf({ lines: true })
    const lines = requestLinesOf(record, 'en')
    expect(requestWaitingLinesOf(record, lines).map((one) => ({ seq: one.line.seq, noMockup: one.noMockup, sizesLater: one.sizesLater }))).toEqual([{ seq: 2, noMockup: true, sizesLater: false }])
    const later = withSizesLater(record)
    expect(requestWaitingLinesOf(later, requestLinesOf(later, 'en')).map((one) => ({ seq: one.line.seq, noMockup: one.noMockup, sizesLater: one.sizesLater }))).toEqual([
      { seq: 1, noMockup: false, sizesLater: true },
      { seq: 2, noMockup: true, sizesLater: false },
    ])
  })

  it('a design the customer put on the line is a mockup, whatever box it lies in: a PDF or a picture; a table is none', () => {
    const record = draftOf({ lines: true })
    const open = requestWaitingLinesOf(record, requestLinesOf(record, 'en'))
    const lineId = open[0]!.line.id
    const file = (contentType: string, over: object = {}) => ({ ...record.request.files!.logos[0]!, id: '00000000-0000-7000-8000-000000000799', lineId, contentType, ...over })
    const waits = (files: object) => {
      const next = { ...record, request: { ...record.request, files: { logos: [], references: [], sheets: [], ...files } } } as DraftRecord
      return requestWaitingLinesOf(next, requestLinesOf(next, 'en')).some((one) => one.line.id === lineId && one.noMockup)
    }
    expect(waits({})).toBe(true)
    expect(waits({ references: [file('application/pdf')] })).toBe(false)
    // On a made-to-measure line the box is the one of the measures, and the office may not read its name: it is there all the same.
    expect(waits({ sheets: [file('image/png', { locked: true, originalName: null })] })).toBe(false)
    expect(waits({ sheets: [file('text/csv')] })).toBe(true)
    expect(waits({ references: [file('application/pdf', { status: 'PENDING' })] })).toBe(true)
  })

  it('Asks & changes: "N lines still wait for a mockup or the sizes · Open Files" (draft and sent); "The factory still sets a price" only once sent', () => {
    const words = orderWords('en')
    const rows = requestWaitRowsOf({ status: 'DRAFT', asks: [], filesHref: '/f', waitingLines: 2, priceToSet: true }, words)
    expect(rows.you).toEqual([{ id: 'lines', mark: 'file', text: '2 lines still wait for a mockup or the sizes', door: { kind: 'link', words: 'Open Files', href: '/f' } }])
    expect(rows.factory).toEqual([])
    const sent = requestWaitRowsOf({ status: 'SENT', asks: [], filesHref: '/f', waitingLines: 1, priceToSet: true }, words)
    expect(sent.you[0]!.text).toBe('1 line still waits for a mockup or the sizes')
    expect(sent.factory.map((row) => row.text)).toEqual(['The factory reads your order and confirms it', 'The factory still sets a price'])
    expect(requestWaitRowsOf({ status: 'SENT', asks: [], filesHref: '/f', waitingLines: 1, priceToSet: true }, orderWords('it')).factory[1]!.text).toBe('La fabbrica deve ancora fissare un prezzo')
  })

  it('"The factory still sets a price": a line that names a product with no price; a line in the customer’s own words never counts', () => {
    const record = draftOf({ status: 'SENT', lines: true })
    const priced = { ...record, request: { ...record.request, lines: record.request.lines.map((line) => ({ ...line, priceNow: '480.00' })) } }
    const open = { ...record, request: { ...record.request, lines: record.request.lines.map((line) => ({ ...line, priceNow: null })) } }
    expect(requestPriceToSet(priced)).toBe(false)
    expect(requestPriceToSet(open)).toBe(true)
    // the DESCRIBED line of the fixture has no price and counts for nothing
    expect((open.request.customLines ?? []).every((line) => line.kind === 'DESCRIBED')).toBe(true)
    // the page: a price holder only (P: the factory price is a price)
    expect(read('./RequestOrderPage.tsx')).toMatch(/const priceToSet = \(shown\?\.seesPrices \?\? false\) && record !== null && requestPriceToSet\(record\)/)
  })

  it('Files › Waiting for files: each line, what it waits for, "Uploads it: you"; "Attach a mockup" on a draft for a line with no mockup', () => {
    const record = withSizesLater(draftOf({ lines: true }))
    const look = lookOf(record)
    const text = textOf(render(createElement(RequestFiles, { title: 'Your order', lines: look.lines, files: look.files, waiting: look.waitingLines!, actions: { onAttachMockup: () => undefined } })))
    expect(text).toContain('sizes come later · Uploads it: you Not here yet')
    expect(text).toContain('no mockup yet · Uploads it: you Not here yet Attach a mockup')
    expect(text).toContain('2 files still wait.')
    // Sent: uploads are closed (a draft's only) — no "Attach a mockup".
    const sent = withSizesLater(draftOf({ status: 'SENT', lines: true }))
    const sentLook = lookOf(sent)
    expect(textOf(render(createElement(RequestFiles, { title: 'Your order', lines: sentLook.lines, files: sentLook.files, waiting: sentLook.waitingLines!, actions: { onAttachMockup: () => undefined } })))).not.toContain('Attach a mockup')
    // The page files the mockup as the line's LOGO.
    expect(read('./RequestOrderPage.tsx')).toContain("part: place.mockup && place.lineId ? 'LOGO' : 'REFERENCE'")
  })
})

describe('the share level on a Draft / Sent order (owr-portal-fb’s ask)', () => {
  it('the read carries productionLevel; at Status no "Progress by line" (as the confirmed order); from Progress on it shows', () => {
    const record = draftOf({ lines: true })
    expect(recordSchema.parse({ ...JSON.parse(JSON.stringify(record)), request: { ...JSON.parse(JSON.stringify(record.request)), productionLevel: 'STATUS' } }).request.productionLevel).toBe('STATUS')
    const draw = (level: RequestLook['productionLevel']) =>
      textOf(render(createElement(RequestOverview, { frame: frameOf(record), look: lookOf(record, level ? { productionLevel: level } : {}), href: `${PREFIX}/orders/requests/r`, prefix: PREFIX, page: null })))
    expect(draw('STATUS')).not.toContain('Progress by line')
    expect(draw('PROGRESS')).toContain('Progress by line')
    expect(draw(undefined)).toContain('Progress by line') // an older answer: nothing hidden
  })
})
