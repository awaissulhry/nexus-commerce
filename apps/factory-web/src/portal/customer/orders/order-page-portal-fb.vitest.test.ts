import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_BETA } from '../../../lib/testing/two-brands'
import type { PortalFileAsk } from './api'
import { orderWords, PREFIX } from './design-data'
import { designScreen as requestScreen, draftOf } from './request/fixtures'
import { askOnRequest, downloadRequestFilesZip, fetchRequestAsks, mayAddRequestFile, portalAskOf, requestDeliveryOf, requestFilesReadOf, requestFilesSideOf, requestLinesOf, requestMaterialsOf, requestStepsOf, requestWaitRowsOf, requestWhereOf } from './request-look'
import { requestFrameOf } from './request-record'
import { AsksChangesBody, canChangeOf, type AsksChangesModel } from './view/AsksChangesWindow'
import { RequestFiles, RequestOverview, type RequestLook, type RequestTabActions } from './view/RequestTabs'

/**
 * owr-portal-fb (PORTAL.md H7 · H8 · L12 · L31; prototype rec.js:83-138 `orderBody('portal', o)`, files.js:23-45, rec.js:596-605 `changesWindow`,
 * rec.js:652 `moneyTab`, ship.js:147 `shipmentsTab`) — a Draft / Sent order draws the confirmed order's body from the confirmed order's parts:
 * Where your order is, Asks & changes with the rows the server returns for a request, Next dates, What you pay, Order facts; the Files tab
 * with Waiting for files and the files body (a file opens in the ONE viewer); "All changes" opens the four-part window; Money and Shipments
 * keep the design's sections. Made-up data only (BRAND-ALPHA); never an office series.
 */

const SERIES = /\b(SO|RQ|SH)-\d{4}-\d+/
const drawCase = (id: string, locale: Locale = 'en') => render(createElement(requestScreen.view, { model: requestScreen.cases.find((item) => item.id === id)!.model }), locale)
const frameOf = (record: DraftRecord) => requestFrameOf(record, { orderName: 'Your order', locale: 'en' }, { mayOrder: true, mayDraft: true, preview: false })
const ASK = (over: Partial<PortalFileAsk> = {}): PortalFileAsk => ({ id: 'ask-1', from: 'YOU', words: { en: 'The logo as a vector file', it: 'Il logo in vettoriale' }, dueOn: null, lateDays: 0, state: 'OPEN', version: 1, askedBy: { who: 'YOU', name: null }, file: null, mayWithdraw: true, ...over })

function lookOf(record: DraftRecord, asks: readonly PortalFileAsk[] = []): RequestLook {
  const words = orderWords('en')
  const frame = frameOf(record)
  const lines = requestLinesOf(record, 'en')
  const side = requestFilesSideOf({ asks, mayAsk: true }, frame.status === 'DRAFT')
  return {
    lines,
    steps: requestStepsOf(frame.status, frame.pieces, words),
    waiting: requestWaitRowsOf({ status: frame.status, asks, filesHref: `${PREFIX}/orders/requests/r?tab=files` }, words),
    materials: requestMaterialsOf(lines, 'Not decided yet'),
    delivery: requestDeliveryOf(record),
    currency: 'EUR',
    remake: null,
    agreedHref: null,
    pricesHref: null,
    held: null,
    files: { read: requestFilesReadOf(record, frame.name, (key) => (key === 'ORDER' ? 'Your order' : 'Lines & mockups')), asks: side.asks, acts: { window: null, zipping: false, said: null, held: null, may: { add: side.may?.add === true, zip: side.may?.zip === true, ask: true } }, viewer: null, picture: true },
  }
}

describe('N22 (session 6) — a hidden address and the fact “Designers see” on a Draft / Sent order', () => {
  it('the delivery says "Hidden by your Admin"; the page’s own fact stands under the book’s', () => {
    const record = draftOf({ status: 'SENT', lines: true })
    const overview = (look: RequestLook) => textOf(render(createElement(RequestOverview, { frame: frameOf(record), look, href: `${PREFIX}/orders/requests/r`, prefix: PREFIX, page: null, actions: {} as RequestTabActions })))
    expect(overview({ ...lookOf(record), delivery: null, deliveryHidden: true })).toContain('Hidden by your Admin')
    expect(overview({ ...lookOf(record), designersSee: 'DESIGNERS-SEE' })).toContain('DESIGNERS-SEE')
    expect(overview(lookOf(record))).not.toContain('Hidden by your Admin')
  })
})

describe('H7 — the Draft / Sent page draws the confirmed order’s Overview (P/rec.js:83-138)', () => {
  it('a draft: Where your order is (Draft · every step to come · NEXT STEP · Progress by line Not started), the flowing cards, no "Nothing waits" kit', () => {
    const text = textOf(drawCase('draft'))
    for (const words of ['Where your order is', 'Draft.', 'Next step', 'Send it to the factory when you are ready.', 'Open points', 'Progress by line', 'Not started', 'Asks & changes', 'Nothing waits.', 'Next dates', 'No promised date yet.', 'Set when the order is confirmed', 'What you pay', 'The factory answers with its price.', 'Order facts', 'Your reference', 'PO-ALPHA-118', 'Material', 'Cowhide · red', 'Delivery', 'Not chosen yet'])
      expect(text, words).toContain(words)
    // the old kit's facts are gone (Subject · Wanted · Lines · Sent on): Order facts are the confirmed order's
    for (const words of ['Sent on', 'Subject']) expect(text, words).not.toContain(words)
    expect(text).not.toMatch(SERIES)
    expect(scanText(drawCase('draft'), BRAND_BETA)).toEqual([])
  })

  it('a sent order: Sent now; Asks & changes says what the server returns — the factory reads it, your open file ask with Open Files', () => {
    const html = drawCase('sent')
    const text = textOf(html)
    for (const words of ['Sent.', 'The factory reads it and confirms it.', 'Waiting on the factory', 'The factory reads your order and confirms it', 'You asked the factory for a file: The logo as a vector file', 'Open Files']) expect(text, words).toContain(words)
    expect(text).not.toContain('Nothing waits.')
    expect(html).toContain(`href="${PREFIX}/orders/requests/00000000-0000-7000-8000-000000000701?tab=files"`)
    expect(html).not.toMatch(SERIES)
  })

  it('the five steps: a draft has none done or now (P/ui.js lifeLine draft -1); sent is the first step, now', () => {
    const words = orderWords('en')
    expect(requestStepsOf('DRAFT', 6, words).map((step) => step.state)).toEqual(['next', 'next', 'next', 'next', 'next'])
    expect(requestStepsOf('DRAFT', 6, words).every((step) => step.sub === 'To come')).toBe(true)
    expect(requestStepsOf('SENT', 6, words).map((step) => step.state)).toEqual(['now', 'next', 'next', 'next', 'next'])
  })

  it('the request’s lines are the order page’s lines: catalogue and own words by seq, the line’s mockup its newest LOGO on it, nothing shipped', () => {
    const record = draftOf({ lines: true })
    const lines = requestLinesOf(record, 'en')
    expect(lines.map((line) => [line.seq, line.style?.name ?? line.description, line.quantity])).toEqual([
      [1, 'Race suit', 4],
      [2, 'Gloves for the spring team', 2],
    ])
    expect(lines[0]!.mockup).toEqual({ name: 'mockup-front.png', pages: 1, fileId: '00000000-0000-7000-8000-000000000701' })
    expect(lines[1]!.mockup).toBeNull()
    expect(lines.every((line) => line.pieces.shipped === 0 && line.promiseDate === null && line.unitPrice === undefined)).toBe(true)
    expect(requestMaterialsOf(lines, 'Not decided yet')).toEqual(['Cowhide · red', 'Not decided yet'])
    expect(requestDeliveryOf(record)).toBeNull()
  })

  it('Asks & changes’ rows: only the kinds the server returns for a request (no deposit, no design, no new row kind)', () => {
    const words = orderWords('en')
    const href = `${PREFIX}/orders/requests/r?tab=files`
    expect(requestWaitRowsOf({ status: 'DRAFT', asks: [], filesHref: href }, words)).toEqual({ you: [], factory: [] })
    const rows = requestWaitRowsOf({ status: 'SENT', asks: [ASK(), ASK({ id: 'ask-2', state: 'ARRIVED', words: { en: 'Photos', it: 'Foto' } })], filesHref: href }, words)
    expect(rows.you.map((row) => [row.mark, row.text])).toEqual([['file', 'The factory sent your file: check it (Photos)']])
    expect(rows.factory.map((row) => [row.mark, row.text])).toEqual([
      ['sent', 'The factory reads your order and confirms it'],
      ['file', 'You asked the factory for a file: The logo as a vector file'],
    ])
    expect(rows.factory[1]!.door).toEqual({ kind: 'link', words: 'Open Files', href })
  })

  it('"Need help with the graphics?" asks the factory at once (owr-s1-p2; the chat stays onAsk); "All changes" opens the window; the stage opens the mockup big', () => {
    const record = draftOf({ lines: true })
    const onAsk = vi.fn()
    const onChanges = vi.fn()
    // owr-s1-p2 (FINISH PORTAL H9): "Ask for help with the graphics" is the one-press act (onDesignerHelp); the chat stays onAsk.
    const actions: RequestTabActions = { onAsk, onDesignerHelp: vi.fn(), onChanges, onMockupBig: vi.fn(), onPicture: vi.fn() }
    const text = textOf(render(createElement(RequestOverview, { frame: frameOf(record), look: lookOf(record), href: `${PREFIX}/orders/requests/r`, prefix: PREFIX, page: null, actions })))
    for (const words of ['Need help with the graphics?', 'Ask for help with the graphics', 'All changes', 'Open big']) expect(text, words).toContain(words)
    const page = readFileSync(new URL('./RequestOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("onAsk: () => (shown ? frame.ask({ type: 'PortalOrderRequest', id, label: shown.title }) : undefined),")
    expect(page).toContain('onMockupBig: mockupBig.open,')
    expect(page).toContain('<AsksChangesWindow')
  })
})

describe('H8 — the Files tab of a Draft / Sent order: Waiting for files and the files body; a file opens in the ONE viewer (P/files.js:23-45)', () => {
  it('the files in the confirmed order’s groups — Your order (the draft’s own), Lines & mockups (a line’s); only files the customer can open', () => {
    const base = draftOf({ lines: true })
    const held = { ...base.request.files!.references[0]!, id: 'f-held', status: 'QUARANTINED', originalName: 'held.pdf' }
    const record: DraftRecord = { ...base, request: { ...base.request, files: { ...base.request.files!, references: [...base.request.files!.references, held] } } }
    const read = requestFilesReadOf(record, 'Your order', (key) => key)
    expect(read.groups.map((group) => [group.key, group.files.map((file) => file.name)])).toEqual([
      ['ORDER', ['reference.pdf', 'sizes-team.xlsx']],
      ['LINES', ['mockup-front.png']],
    ])
    expect(read.total).toBe(3)
    expect(read.groups[1]!.files[0]!.line).toEqual({ id: '00000000-0000-7000-8000-000000000751', seq: 1 })
    expect(read.groups.flatMap((group) => group.files).every((file) => file.from.type === 'PortalOrderRequest' && file.audience === 'CUSTOMER_CAN_SEE')).toBe(true)
  })

  it('the tab: the answer line, Waiting for files with your ask, Files with The picture of the order…, Download all and Add a file… (a draft)', () => {
    const record = draftOf({ lines: true })
    const look = lookOf(record, [ASK()])
    const actions: RequestTabActions = { onPicture: vi.fn(), onAddFile: vi.fn(), onAskFile: vi.fn(), onDownloadAll: vi.fn(), files: { onOrderOpen: vi.fn() } }
    const text = textOf(render(createElement(RequestFiles, { title: 'Your order · Race suits', lines: look.lines, files: look.files, actions })))
    for (const words of ['3 files.', '1 file still waits.', 'Waiting for files', 'The logo as a vector file', 'Uploads it: the factory', 'Ask the factory for a file…', 'The picture of the order…', 'Download all', 'Add a file…', 'mockup-front.png'])
      expect(text, words).toContain(words)
    // s3-files (owner round 12-17, N31; pin moved on purpose — the shared list): ONE list of tiles, no group heads.
    for (const head of ['Your order', 'Lines & mockups']) expect(text, head).not.toContain(head)
    // a sent order takes no new file (the server's rule): no Add a file…
    const sent = lookOf(draftOf({ status: 'SENT', lines: true }))
    expect(textOf(render(createElement(RequestFiles, { title: 'Your order 7', lines: sent.lines, files: sent.files, actions })))).not.toContain('Add a file…')
  })

  it('Add a file… only on a draft, for who keeps drafts and uploads, uploads open, never a preview', () => {
    const rights = { mayDraft: true, mayUpload: true, preview: false }
    expect(mayAddRequestFile(draftOf(), rights)).toBe(true)
    expect(mayAddRequestFile(draftOf({ status: 'SENT' }), rights)).toBe(false)
    expect(mayAddRequestFile(draftOf(), { ...rights, preview: true })).toBe(false)
    expect(mayAddRequestFile(draftOf(), { ...rights, mayUpload: false })).toBe(false)
    const closed = draftOf()
    expect(mayAddRequestFile({ ...closed, request: { ...closed.request, uploads: { open: false, words: 'Send it by e-mail' } } }, rights)).toBe(false)
  })

  it('the request’s asks: GET / POST /portal/order-requests/:id/file-asks; a refused read is none; the view keeps your own asks only', async () => {
    const view = { id: 'a1', version: 2, what: 'Photos', dueOn: null, lateDays: 0, askedBy: { who: 'YOU' as const, name: null }, state: 'ARRIVED', answered: { file: { id: 'f1', name: 'photo.jpg' } }, may: { withdraw: false } }
    expect(portalAskOf(view)).toMatchObject({ id: 'a1', from: 'YOU', state: 'ARRIVED', words: { en: 'Photos', it: 'Photos' }, file: { id: 'f1', name: 'photo.jpg' }, version: 2 })
    expect(portalAskOf({ ...view, state: 'ACCEPTED' })).toBeNull()
    const get = vi.fn(async (_path: string) => ({ asks: [view], may: { ask: true } }))
    const post = vi.fn(async (_path: string) => ({ ask: { id: 'a2' } }))
    const api = { get, post } as unknown as ApiClient
    expect(await fetchRequestAsks(api, 'r-1')).toMatchObject({ mayAsk: true, asks: [{ id: 'a1' }] })
    expect(get.mock.calls[0]![0]).toBe('/portal/order-requests/r-1/file-asks')
    await askOnRequest(api, 'r-1', { what: 'Photos' }, 'key-1')
    expect(post.mock.calls[0]![0]).toBe('/portal/order-requests/r-1/file-asks')
    const refused = { get: vi.fn(async () => Promise.reject(new ApiError('forbidden', 403, 'forbidden', 'no'))) } as unknown as ApiClient
    expect(await fetchRequestAsks(refused, 'r-1')).toEqual({ asks: [], mayAsk: false })
    expect(requestFilesSideOf(null, true)).toEqual({ asks: [], may: { add: true, ask: false, zip: true } })
    const bytes = vi.fn(async (_path: string, _init: { onHeaders: (headers: Headers) => void }) => {
      _init.onHeaders(new Headers({ 'content-disposition': 'attachment; filename="order-7-files.zip"' }))
      return new Uint8Array([80, 75])
    })
    expect(await downloadRequestFilesZip({ bytes } as unknown as ApiClient, 'r-1', 'key-2')).toEqual({ bytes: new Uint8Array([80, 75]), fileName: 'order-7-files.zip' })
    expect(bytes.mock.calls[0]![0]).toBe('/portal/order-requests/r-1/files/zip')
  })

  it('the page opens a file in the ONE viewer (Download at the click) and writes through the request’s own routes', () => {
    const page = readFileSync(new URL('./RequestOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("onOrderOpen: (fileId, mode, opener) => (mode === 'preview' ? viewer.openAt(fileId, opener ?? null) : downloadFile(fileId)),")
    expect(page).toContain('const filesActs = useFilesTabActs({ api, orderId: id, side, filesOpen: frame.me.filesOpen !== false, held, reload: reloadFiles, port: filesPort, onDesign, designOn })')
    expect(page).toContain("ask: (body, key) => askOnRequest(api, id, body, key),")
    // owr-s1-p4 (FINISH PORTAL H6): a file of the request is a REFERENCE; "Attach a mockup" on a line files its LOGO (the line's mockup).
    expect(page).toContain("putDraftFile(draftPort, id, file, { part: place.mockup && place.lineId ? 'LOGO' : 'REFERENCE', lineId: place.lineId, name })")
    expect(page).toContain('zip: () => downloadRequestFilesZip(api, id),')
  })
})

describe('L12 — "All changes" on a Draft / Sent order opens the four-part window (P/rec.js:596-605 changesWindow)', () => {
  const model = (over: Partial<AsksChangesModel> = {}): AsksChangesModel => ({
    open: true,
    title: 'Your order 7 · Race suits',
    record: { seesPrices: true, milestones: [], order: { status: 'REQUESTED', reconfirmNeeded: false, design: null, orderDate: '2026-11-20T09:00:00.000Z' } },
    stage: 'pre',
    sent: { at: '2026-11-21T10:00:00.000Z', who: { face: 'YOU', name: null, departmentNo: null } },
    you: [],
    factory: [{ id: 'sent', mark: 'sent', text: 'The factory reads your order and confirms it', door: null }],
    requests: null,
    items: [],
    log: null,
    ask: false,
    ...over,
  })

  it('"Can it still change?": before the factory answers — take it back, change it, send it again; each part now, then after the factory confirms', () => {
    const can = canChangeOf('pre', true)
    expect(can.sentence).toBe('changes.can.sentence.free')
    expect(can.next).toBe('changes.can.next.confirmed')
    expect(can.parts.map((row) => [row.part, row.now, row.next])).toEqual([
      ['lines', 'can', 'yes'],
      ['design', 'can', 'yes'],
      ['promise', 'yes', 'yes'],
      ['price', 'yes', 'yes'],
      ['delivery', 'can', 'can'],
    ])
    expect(canChangeOf('pre', false).parts.map((row) => row.part)).not.toContain('price')
  })

  it('the window: Waiting (the factory reads it) · Yes, until the factory answers · Not confirmed yet with "Your order · Sent by You" · What changed', () => {
    const text = textOf(render(createElement(AsksChangesBody, { model: model() })))
    for (const words of ['Waiting', 'The factory reads your order and confirms it', 'Yes, until the factory answers.', 'Take it back, change it, send it again.', 'Next: after the factory confirms', 'Not confirmed yet', 'The factory did not confirm the order yet.', 'Your order', 'Sent by You · 21/11', 'What changed'])
      expect(text, words).toContain(words)
    expect(text).not.toContain('The factory’s confirmation')
    expect(textOf(render(createElement(AsksChangesBody, { model: model({ sent: null }) })))).not.toContain('Sent by')
    expect(textOf(render(createElement(AsksChangesBody, { model: model() }), 'it'))).toContain('Sì, finché la fabbrica non risponde. Riprendetelo, cambiatelo, inviatelo di nuovo.')
  })

  it('the page reads the newest Send of the request’s ONE log; no "Ask for a change…" before Confirm; the old log-only window is gone', () => {
    const page = readFileSync(new URL('./RequestOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("page.rows.find((row) => actionKeyOf(row.action) === 'SENT')")
    expect(page).toContain('stage: changesStageOf(shown,')
    expect(page).toContain('ask: false,')
    expect(page).not.toContain('AllChangesWindow')
  })
})

describe('L31 — Money and Shipments of a Draft / Sent order keep the design’s sections (P/rec.js:652, ship.js:147)', () => {
  it('Money: the answer line, Totals, Payments, Invoices & credit notes, Price check with Open Prices — no amount the factory did not set', () => {
    const text = textOf(drawCase('draft-money'))
    for (const words of ['The factory did not set its price yet.', 'The payment plan starts with the price.', 'Totals', 'No price yet.', 'Payments', 'The plan starts when the price is set.', 'Invoices & credit notes', 'No invoice yet. The invoice comes when the order ships.', 'Price check', 'Nothing to compare yet.', 'Open Prices'])
      expect(text, words).toContain(words)
    expect(text).not.toMatch(/€\s?\d/)
  })

  it('Shipments: Not shipped yet · Where every garment is (every piece Not started) · Shipments · Complaints & returns · Money ›', () => {
    const text = textOf(drawCase('draft-shipments'))
    for (const words of ['Not shipped yet.', 'We tell you here when a parcel leaves.', 'Where every garment is', 'Not started', 'Race suit', 'Shipments', 'Nothing shipped yet.', 'Complaints & returns', 'Nothing reported for this order.', 'Invoices and payments are on Money'])
      expect(text, words).toContain(words)
    expect(text).not.toContain('Report a complaint or a return…')
    const where = requestWhereOf(requestLinesOf(draftOf({ lines: true }), 'en'))
    expect([where.ordered, where.left, where.parts]).toEqual([6, 0, [{ place: 'waiting', pieces: 6 }]])
  })

  it('every case of the screen draws in both languages with no raw key and no office series', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const entry of requestScreen.cases) {
        const html = render(createElement(requestScreen.view, { model: entry.model }), locale)
        expect(html, `${entry.id} ${locale}`).not.toMatch(/\b(request|look|money|ship|filesTab|changes|tabs|priceCheck)\.[a-zA-Z]+\.?[a-zA-Z]*/)
        expect(html, `${entry.id} ${locale}`).not.toMatch(SERIES)
      }
    }
  })
})
