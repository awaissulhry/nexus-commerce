import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { orderLineSchema, type OrderLine, type OrderRecord } from './api'
import { dayAt, orderRecord, PREFIX, progressRead, requestsOf, shipmentsRead } from './design-data'
import { typeOfName, viewerFileOf } from '../../../lib/order-lines/mockup-big' // owr-s4-f2b: moved to lib
import { orderLineRowsOf } from './order-lines'
import { WhereLook, type WhereLookModel } from './view/overview/LookWhere'
import { LinesTab } from './view/LinesTab'
import type { OrderRecordActions, OrderRecordViewModel } from './view/OrderRecordView'

/**
 * owr-s2-19 step 2 ("Open big"; prototype ui.js:231 mockViewer `mk-stage` "Open it big" + the pill "Open big", rec.js:370 the line's
 * picture "Open the mockup of line N"; look S2-7) — the portal order page opens a line's design file big in the ONE file viewer (S1's
 * lib/record-thread FileViewer), on owr-s2-9c's `lines[].mockup.fileId`. The file is the line's own (the read's walls: shared with this
 * customer, available, past the content wall); the viewer reads it through GET /files/:fileId and …/download. Made-up data only.
 * Written, not run (the Owner's rule: checks at the end).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const small = (url: string) => ({ small: { url, expiresAt: dayAt(1) } })
const lineOf = (over: Partial<OrderLine> = {}): OrderLine => ({ ...orderRecord().lines[0]!, ...over })
const MOCKUP = { name: 'Race-suit-new-design-mockup-1.pdf', pages: 1, fileId: 'f1f1f1f1-0000-4000-8000-000000000901' }
const where = (lines: readonly OrderLine[]): WhereLookModel => ({
  life: 'confirmed',
  tone: 'emerald',
  head: 'Confirmed',
  line: 'The factory prepares the work.',
  cancelled: null,
  steps: [],
  next: 'The factory prints the work.',
  facts: { pieces: 3, promised: '—', open: 0 },
  lines,
  where: null,
  linesHref: '/p/BRAND-BETA/orders/o-1?tab=lines',
  info: 'Where your order is.',
  failed: null,
})
const opened: Array<{ fileId: string; name: string }> = []
const onOpenBig = (file: { readonly fileId: string; readonly name: string }) => void opened.push({ ...file })
const drawWhere = (lines: readonly OrderLine[], locale: 'en' | 'it' = 'en', withDoor = true) => render(createElement(WhereLook, { model: where(lines), ...(withDoor ? { onOpenBig } : {}) }), locale)

function viewModel(record: OrderRecord, over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab: 'lines',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'ready', read: progressRead() },
    requests: { state: 'ready', items: requestsOf() },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'hidden', read: null },
    waitingHref: `${PREFIX}/waiting`,
    ...over,
  }
}
const recordWith = (lines: readonly OrderLine[]): OrderRecord => ({ ...orderRecord(), lines: [...lines] })
const drawLines = (record: OrderRecord, actions: OrderRecordActions = {}, locale: 'en' | 'it' = 'en') => render(createElement(LinesTab, { model: viewModel(record), record, actions }), locale)

describe('owr-s2-19 step 2 — the read: `mockup.fileId` (owr-s2-9c)', () => {
  it('reads the mockup’s file id; an older answer without it parses (no "Open big")', () => {
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, mockup: MOCKUP }).mockup?.fileId).toBe(MOCKUP.fileId)
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, mockup: { name: 'm.pdf', pages: 1 } }).mockup?.fileId).toBeUndefined()
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, mockup: null }).mockup).toBeNull()
  })

  it('a line opens big only with its own design file (the table’s row says so)', () => {
    const rows = orderLineRowsOf(recordWith([lineOf({ id: 'l-1', mockup: MOCKUP }), lineOf({ id: 'l-2', seq: 2, mockup: { name: 'm.pdf', pages: 1 } }), lineOf({ id: 'l-3', seq: 3, mockup: null })]))
    expect(rows.map((row) => row.opensBig)).toEqual([true, false, false])
  })
})

describe('owr-s2-19 step 2 — the Overview’s stage: "Open big" (P/ui.js:231)', () => {
  it('a line with its design file: the whole stage is ONE door "Open the mockup big" ("Open it big"), the pill "Open big" with its expand icon', () => {
    const html = drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: MOCKUP })])
    // owr-s2-where (pins moved): the stage is the shared face's (lib/mockup-view MockStage): its door covers it, the dark pill at its corner.
    expect(html).toContain('class="fw-mk-stage is-door"')
    expect(html).toContain('aria-label="Open the mockup big"')
    expect(html).toContain('title="Open it big"')
    expect(html.match(/class="fw-mk-door"/g)?.length).toBe(1)
    expect(textOf(html)).toContain('Open big')
    expect(html).toMatch(/class="fw-mk-zoom"><svg[^>]*lucide-expand/)
    // the caption still names the file and the A4 page
    expect(textOf(html)).toContain('Race-suit-new-design-mockup-1.pdf A4 page · front and back on one page')
  })

  it('Italian in the portal’s register', () => {
    const html = drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: MOCKUP })], 'it')
    expect(html).toContain('aria-label="Aprite il mockup in grande"')
    expect(textOf(html)).toContain('Aprite in grande')
  })

  it('no design file (or no door from the page): the stage stays a picture — no button, no pill', () => {
    for (const html of [drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: { name: 'm.pdf', pages: 1 } })]), drawWhere([lineOf({ mockup: MOCKUP })], 'en', false)]) {
      expect(html).not.toContain('fw-mk-door')
      expect(html).not.toContain('is-door')
      expect(textOf(html)).not.toContain('Open big')
    }
  })

  it('the door opens THE SHOWN LINE’s own file (its id and name), the stage gets the focus back (event.currentTarget)', () => {
    const view = read('./view/overview/LookWhere.tsx')
    expect(view).toContain('const big = onOpenBig && line?.mockup?.fileId ? { fileId: line.mockup.fileId, name: line.mockup.name } : null')
    expect(view).toContain('open: (returnTo: HTMLElement) => onOpenBig(big, returnTo)')
    expect(read('../../../lib/mockup-view/MockupView.tsx')).toContain('onClick={(event) => open(event.currentTarget)}')
    expect(read('./view/OverviewTab.tsx')).toContain('{...(actions?.onMockupBig ? { onOpenBig: actions.onMockupBig } : {})}')
  })

  it('the pill’s look: tokens only, shown on hover and focus, always on a touch screen', () => {
    // owr-s2-where (pins moved to the shared face, lib/mockup-view; P/v2.css:729 `.mk-zoom` rgb(17 24 39 / .82) on white words): the pill
    // is the design's dark glass in light and dark — the DS shadow colour at 82 %, the DS white; no raw colour.
    const css = read('../../../lib/mockup-view/mockup-view.css')
    expect(css).toContain('.fw-mk-door {\n  position: absolute;\n  inset: 0;')
    expect(css).toContain('cursor: zoom-in;')
    expect(css).toContain('background: rgb(var(--nds-shadow-rgb) / 0.82);\n  color: var(--nds-white);')
    expect(css).toContain('@media (hover: none) {\n  .fw-mk-zoom {\n    opacity: 1;')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/)
  })
})

describe('owr-s2-19 step 2 — a line’s picture on Lines: "Open the mockup of line N" (P/rec.js:370)', () => {
  it('with its design file and the page’s door: the picture is a button; else a picture hidden from a reader', () => {
    const record = recordWith([lineOf({ id: 'l-1', picture: small('https://files.example.com/l1.png'), mockup: MOCKUP }), lineOf({ id: 'l-2', seq: 2, mockup: null })])
    const html = drawLines(record, { onMockupBig: () => undefined })
    expect(html).toContain('aria-label="Open the mockup of line 1"')
    expect(html.match(/class="fw-ol-pic is-big"/g)?.length).toBe(1)
    expect(html).not.toContain('Open the mockup of line 2')
    expect(drawLines(record)).not.toContain('fw-ol-pic is-big') // no door from the page: a picture
    expect(drawLines(record, { onMockupBig: () => undefined }, 'it')).toContain('aria-label="Aprite il mockup della riga 1"')
  })

  it('the press opens the row’s OWN line file (looked up by the row id in this record), never another', () => {
    const tab = read('./view/LinesTab.tsx')
    expect(tab).toContain('const mockup = record.lines.find((line) => line.id === rowId)?.mockup')
    expect(tab).toContain('if (mockup?.fileId) actions?.onMockupBig?.({ fileId: mockup.fileId, name: mockup.name }, returnTo)')
    const table = read('../../../lib/order-lines/view/OrderLinesTable.tsx')
    expect(table).toContain('if (row?.opensBig && actions?.onOpenBig) {')
    expect(table).toContain('onClick={(event) => actions.onOpenBig?.(row.id, event.currentTarget)}')
    expect(read('../../../lib/order-lines/order-lines.css')).toContain('.fw-ol-pic.is-big { box-sizing: border-box; padding: 0; font: inherit; cursor: zoom-in; }')
  })
})

describe('owr-s2-19 step 2 — the ONE file viewer (S1’s), read through the files’ own walls', () => {
  it('the page mounts S1’s FileViewer (imported, never copied) with the hook’s one file, its Download, its Try again; the actions wire both doors', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain("import { FileViewer } from '../../../lib/record-thread/popups/view/FileViewer'")
    expect(page).toContain('const mockupBig = useMockupBig(api, (key) => setNotice({ tone: \'danger\', key }))')
    expect(page).toContain('onMockupBig: mockupBig.open,')
    expect(page).toContain('returnFocusTo={mockupBig.model.returnTo}')
    expect(page).toContain('onDownload={mockupBig.onDownload}')
    expect(page).toContain('onRetry={mockupBig.onRetry}')
  })

  it('the hook: the file’s facts by GET /files/:fileId, the bytes by …/download (the 60-second address), one opening at a time', () => {
    const hook = read('../../../lib/order-lines/mockup-big.ts') // owr-s4-f2b: moved to lib
    expect(hook).toContain('api.get(`/files/${encodeURIComponent(fileId)}`, { schema: metaSchema })')
    expect(hook).toContain('const { download } = await downloadLink(api, fileId)')
    expect(hook).toContain('const still = () => ticket.current === mine')
    expect(hook).toContain('URL.revokeObjectURL(blob.current)')
    expect(hook).not.toMatch(/function FileViewer|<Modal|<Lightbox/) // the viewer is S1's
  })

  it('the viewer’s file: the facts once read, the line’s name and the type its name says before; failed and held as the viewer shows them', () => {
    const before = viewerFileOf({ fileId: 'f-1', name: 'mockup.pdf', meta: null, src: null, failed: false })
    expect(before).toMatchObject({ id: 'f-1', name: 'mockup.pdf', contentType: 'application/pdf', status: 'AVAILABLE', mayOpen: true, src: null, downloadHref: null })
    expect(before.failed).toBeUndefined()
    const meta = { id: 'f-1', originalName: 'Race-suit-mockup-v2.png', contentType: 'image/png', sizeBytes: 204800, kind: 'PHOTO', status: 'AVAILABLE', quarantineReason: null, versionNo: 2 }
    expect(viewerFileOf({ fileId: 'f-1', name: 'mockup.pdf', meta, src: 'blob:x', failed: false })).toMatchObject({ name: 'Race-suit-mockup-v2.png', contentType: 'image/png', kind: 'PHOTO', sizeBytes: 204800, versionNo: 2, src: 'blob:x' })
    expect(viewerFileOf({ fileId: 'f-1', name: 'm.pdf', meta: null, src: null, failed: true }).failed).toBe(true)
    expect(viewerFileOf({ fileId: 'f-1', name: 'm.pdf', meta: { ...meta, status: 'QUARANTINED', quarantineReason: 'scan_pending' }, src: null, failed: false })).toMatchObject({ status: 'QUARANTINED', quarantineReason: 'scan_pending' })
    expect(viewerFileOf({ fileId: 'f-1', name: 'm.pdf', meta: { ...meta, kind: 'SOMETHING' }, src: null, failed: false }).kind).toBe('DOCUMENT')
  })

  it('the type a name says until the facts come', () => {
    expect(typeOfName('a.PDF')).toBe('application/pdf')
    expect(typeOfName('a.jpeg')).toBe('image/jpeg')
    expect(typeOfName('a.png')).toBe('image/png')
    expect(typeOfName('a.ai')).toBe('application/octet-stream')
  })
})

describe('owr-s2-19 step 2 — BRAND WALL', () => {
  it('Brand Beta’s stage and Lines hold nothing of Brand Alpha: its own file, its own names (made-up)', () => {
    const beta = lineOf({ style: { code: BRAND_BETA.numbers.style, name: 'Beta jacket' }, picture: small('https://files.example.com/beta.png'), mockup: { name: BRAND_BETA.fileName, pages: 1, fileId: BRAND_BETA.ids.file } })
    const stage = drawWhere([beta])
    expect(scanText(textOf(stage), BRAND_ALPHA)).toEqual([])
    expect(stage).not.toContain(BRAND_ALPHA.ids.file)
    const lines = drawLines(recordWith([beta]), { onMockupBig: () => undefined })
    expect(scanText(textOf(lines), BRAND_ALPHA)).toEqual([])
    expect(lines).not.toContain(BRAND_ALPHA.ids.file)
  })
})

describe('owr-s2-19 step 2 — the words in en and it, no "⋯"', () => {
  it('look.mock.big · bigAria · bigTitle (portal-orders) and openBig (order-lines)', () => {
    expect(CATALOGUE.en['portal-orders']!['look.mock.big']).toBe('Open big')
    expect(CATALOGUE.en['portal-orders']!['look.mock.bigAria']).toBe('Open the mockup big')
    expect(CATALOGUE.en['portal-orders']!['look.mock.bigTitle']).toBe('Open it big')
    expect(CATALOGUE.en['order-lines']!['openBig']).toBe('Open the mockup of line {seq}')
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['look.mock.big', 'look.mock.bigAria', 'look.mock.bigTitle']) {
        expect(CATALOGUE[locale]['portal-orders']![key], `${locale} ${key}`).toBeTruthy()
        expect(CATALOGUE[locale]['portal-orders']![key]).not.toContain('⋯')
      }
      expect(CATALOGUE[locale]['order-lines']!['openBig']).toContain('{seq}')
    }
  })
})

// ── owr-s2-19 step 3 (look M-49; P/rec.js:375-376 `leNote`): the line's notes on the portal order page's Lines ────────────────────────
// The design's per-line note `it.note` ("On the order — the factory sees it") is the customer's own line text: on an order line that is
// `description` (the office writes it as "On the order — the customer sees it"). `note` on an order line is the FLOOR's ("For the floor —
// no prices"): the portal's schema never names it (record-read PW-O02), even now that owr-s2-9c's answer carries it.
describe('owr-s2-19 step 3 — line notes on Lines: the notes icon per line, "On the order — the factory sees it"', () => {
  it('a product line’s note is its own line text (`description`); a line with no product has none (its words are its name)', () => {
    const rows = orderLineRowsOf(recordWith([lineOf({ id: 'l-1', description: ' Logo on the left sleeve. ' }), lineOf({ id: 'l-2', seq: 2, description: null }), lineOf({ id: 'l-3', seq: 3, style: null, description: 'Two race suits as the photo' })]))
    expect(rows.map((row) => row.note)).toEqual(['Logo on the left sleeve.', null, null])
  })

  it('every line carries the icon; a line with a note shows its row open under it; Italian in the portal’s register', () => {
    const record = recordWith([lineOf({ id: 'l-1', description: 'Logo on the left sleeve, as the sample.' }), lineOf({ id: 'l-2', seq: 2, description: null })])
    const html = drawLines(record)
    expect(html.match(/aria-label="(?:Hide the notes|Notes) of this line"/g)?.length).toBe(2)
    expect(textOf(html)).toContain('On the order — the factory sees it Logo on the left sleeve, as the sample.')
    expect(html.match(/class="fw-ol-notes"/g)?.length).toBe(1) // the line without a note stays closed until pressed
    const italian = drawLines(record, {}, 'it')
    expect(textOf(italian)).toContain('Sull’ordine — la fabbrica la vede')
    expect(italian).toContain('aria-label="Nascondete le note di questa riga"')
  })

  it('THE WALL: the floor’s line note (`note`) never reaches the page — the schema drops it, the notes row never draws it', () => {
    expect(Object.keys(orderLineSchema.shape)).not.toContain('note')
    const FLOOR = 'For the floor: stitch the cuffs twice'
    const parsed = orderLineSchema.parse({ ...orderRecord().lines[0]!, description: null, note: FLOOR })
    expect('note' in parsed).toBe(false)
    const html = drawLines(recordWith([parsed]))
    expect(html).not.toContain(FLOOR)
    expect(read('./order-lines.ts')).toContain('note: line.style ? line.description?.trim() || null : null,')
  })

  it('BRAND WALL: Brand Beta’s Lines hold nothing of Brand Alpha (its own line text only)', () => {
    const beta = recordWith([lineOf({ id: 'l-1', style: { code: BRAND_BETA.numbers.style, name: 'Beta jacket' }, description: BRAND_BETA.message })])
    const html = drawLines(beta)
    expect(textOf(html)).toContain(BRAND_BETA.message)
    expect(scanText(textOf(html), BRAND_ALPHA)).toEqual([])
  })
})
