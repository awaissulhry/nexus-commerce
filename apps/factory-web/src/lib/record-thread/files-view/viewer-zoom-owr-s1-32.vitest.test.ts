import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../i18n/messages'
import type { OrderFile } from './model'
import { orderViewerActsOf } from './use-order-file-viewer'

/**
 * owr-s1-32 (the full list's row 2, the Owner's yes 2026-12-02 with 1A: the button says "Zoom…") — the ONE file viewer offers the design's
 * `e.open` (prototype dl.js:80, first in its foot) on a line's design page: the host's big page window (S2's BigPage #2561, prototype
 * ui.js:245-250 mockModal — no scan code drawn). The office order page is the host: its print read (useMockupPages) knows the design
 * pages and answers only who prints or the order's designer; lib never imports the office's parts (the portal shares lib).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const file = (id: string): OrderFile => ({
  id,
  name: 'SEED-JKT-02 design.pdf',
  kind: 'DOCUMENT',
  category: null,
  contentType: 'application/pdf',
  sizeBytes: 3_000,
  versionNo: 1,
  at: '2026-12-02T10:00:00.000Z',
  from: { type: 'SalesOrder', id: '0190f0e2-8000-7000-8000-000000000001', label: 'SEED-SO-0001' },
  line: null,
  audience: 'OFFICE_ONLY',
  bodyData: false,
  alsoOn: [],
  alsoOnOther: 0,
  inThread: null,
  version: 3,
})

describe('owr-s1-32 — "Zoom…" in the file viewer on a line\'s design page', () => {
  it('the design\'s order: Zoom first, then Versions and details, then Money; only where the host says the file is a design page', () => {
    const page = file('f-design')
    expect(orderViewerActsOf(page, { details: () => true, money: false, zoom: (one) => one.id === 'f-design' })).toEqual(['zoom', 'details'])
    expect(orderViewerActsOf(file('f-other'), { details: () => false, money: false, zoom: (one) => one.id === 'f-design' })).toEqual([])
    expect(orderViewerActsOf(page, { details: () => false, money: false })).toEqual([]) // no host zoom: none, as before
    expect(orderViewerActsOf(null, { details: () => true, money: true, zoom: () => true })).toEqual([])
  })
  it('the files view: office only, where the host gives its window; the viewer closes first (ONE window at a time)', () => {
    const view = read('./view/FilesView.tsx')
    // owr-s1-f14b (CHAT 11): the customer face zooms too when its host gives the window (the portal's lines' design pages).
    expect(view).toContain('zoom: (one) => !!actions?.onViewerZoom && !!actions.viewerZoomOf?.(one.id),')
    expect(view).toContain("label: t('order.zoom'),")
    expect(view).toMatch(/actions\?\.onViewerClose\?\.\(\)\n\s+actions\?\.onViewerZoom\?\.\(shown\.id\)/)
  })
  it('the office order page is the host: its print read on Files too, the zoom handed to the files, the window drawn at page level', () => {
    const container = read('../../../areas/_shared/record-thread/use-order-files.ts')
    expect(container).toContain('...(input.zoom ? { viewerZoomOf: input.zoom.has, onViewerZoom: input.zoom.open } : {}),')
    const page = read('../../../areas/sales/orders/record/OrderRecord.tsx')
    expect(page).toContain("tab === 'overview' || tab === 'production' || tab === 'files', mayReadPlaces(session.permissions))")
    expect(page).toContain('zoom: { has: (fileId) => mockupPages.pages.some((page) => page.fileId === fileId), open: setZoomAt },')
    expect(page).toContain('onZoomClose: () => setZoomAt(null),')
    const view = read('../../../areas/sales/orders/record/view/OrderRecordView.tsx')
    expect(view).toContain('{model.zoomAt && model.mockupPages ? <ZoomPage pagesRead={model.mockupPages} fileId={model.zoomAt} onClose={() => actions?.onZoomClose?.()} /> : null}')
    const zoom = read('../../../areas/sales/orders/record/view/overview/ZoomPage.tsx')
    expect(zoom).toContain('const start = pagesRead.pages.findIndex((page) => page.fileId === fileId)')
    expect(zoom).toContain('if (!page) return null')
    expect(zoom).toContain('<BigPage')
    // lib never imports the office order's parts (the portal shares lib): the window is the host's.
    expect(read('./view/FilesView.tsx')).not.toMatch(/from '[./]*areas\/sales\//)
  })
  it('the words: "Zoom…" (the Owner\'s 1A — the window draws no scan code), Italian "Ingrandisci…"', () => {
    const say = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, ['record-thread-files-view'])['record-thread-files-view'] ?? {})
    expect(say('en')('order.zoom')).toBe('Zoom…')
    expect(say('it')('order.zoom')).toBe('Ingrandisci…')
  })
})
