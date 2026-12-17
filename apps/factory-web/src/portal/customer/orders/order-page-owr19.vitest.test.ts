import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { orderLineSchema, type OrderLine } from './api'
import { dayAt, orderRecord } from './design-data'
import { typeOfName, viewerFileOf } from '../../../lib/order-lines/mockup-big' // owr-s4-f2b: moved to lib
import { WhereLook, type WhereLookModel } from './view/overview/LookWhere'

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

describe('owr-s2-19 step 2 — the read: `mockup.fileId` (owr-s2-9c)', () => {
  it('reads the mockup’s file id; an older answer without it parses (no "Open big")', () => {
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, mockup: MOCKUP }).mockup?.fileId).toBe(MOCKUP.fileId)
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, mockup: { name: 'm.pdf', pages: 1 } }).mockup?.fileId).toBeUndefined()
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, mockup: null }).mockup).toBeNull()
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
  it('Brand Beta’s stage holds nothing of Brand Alpha: its own file, its own names (made-up)', () => {
    const beta = lineOf({ style: { code: BRAND_BETA.numbers.style, name: 'Beta jacket' }, picture: small('https://files.example.com/beta.png'), mockup: { name: BRAND_BETA.fileName, pages: 1, fileId: BRAND_BETA.ids.file } })
    const stage = drawWhere([beta])
    expect(scanText(textOf(stage), BRAND_ALPHA)).toEqual([])
    expect(stage).not.toContain(BRAND_ALPHA.ids.file)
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

