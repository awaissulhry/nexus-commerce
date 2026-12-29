import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../record-thread/parts/testing'
import { FileTag, MockCap, MockSheet, MockStage, MockStrip, MockThumb } from './MockupView'
import { dayAt, orderRecord } from '../../portal/customer/orders/design-data'
import type { OrderLine } from '../../portal/customer/orders/api'
import { WhereLook, type WhereLookModel } from '../../portal/customer/orders/view/overview/LookWhere'
import { DeptStrip } from '../department/view/DeptStrip'
import type { Department } from '../department/model'
import { LinesWhere } from '../../areas/sales/orders/record/view/overview/FlowParts'

/**
 * owr-s2-where (the Owner's two pictures of 2026-12-02: the portal's "Where your order is", the office's "Where it is now"; prototype
 * ui.js:207-238 mockPage / mockViewer, ui.js:70 deptStrip, v2.css:689 + 718-732 + 139-145 + 896) — the ONE face of an order's design page in
 * both doors, and the card's parts the design draws. Made-up data only.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: Parameters<typeof render>[0], locale: 'en' | 'it' = 'en') => render(node, locale)

describe('the shared face (lib/mockup-view)', () => {
  it('the file tile: PDF red, JPG / PNG blue, XLSX green, anything else grey with its own letters', () => {
    expect(html(createElement(FileTag, { name: 'Team-suit-rider-19-mockup-1.pdf' }))).toBe('<span class="fw-mk-fic is-danger" aria-hidden="true">PDF</span>')
    expect(html(createElement(FileTag, { name: 'look-suit-2-design.png' }))).toContain('class="fw-mk-fic is-info"')
    expect(html(createElement(FileTag, { name: 'page.jpeg' }))).toContain('>JPG<')
    expect(html(createElement(FileTag, { name: 'sizes.xlsx' }))).toContain('class="fw-mk-fic is-success"')
    expect(html(createElement(FileTag, { name: 'page.tiff' }))).toBe('<span class="fw-mk-fic is-neutral" aria-hidden="true">TIFF</span>')
  })

  it('the stage: with a door the whole stage opens the page big (its label, the pill "Open big"); without, no button', () => {
    const door = html(createElement(MockStage, { open: () => undefined, openLabel: 'Open the mockup big', openShort: 'Open big', children: 'page' }))
    expect(door).toContain('class="fw-mk-stage is-door"')
    expect(door).toContain('<button type="button" class="fw-mk-door" aria-label="Open the mockup big" title="Open the mockup big">')
    expect(door).toMatch(/class="fw-mk-zoom"><svg[^>]*lucide-expand/)
    const quiet = html(createElement(MockStage, { plain: true, children: 'page' }))
    expect(quiet).toBe('<div class="fw-mk-stage is-plain"><span class="fw-mk-fit">page</span></div>')
  })

  it('a page keeps its own shape (across: full width; upright: full height); its picture, the host’s content, or the waiting words', () => {
    expect(html(createElement(MockSheet, { src: 'data:image/png;base64,AA', width: 1188, height: 840, waiting: 'The page is drawn…' }))).toBe('<span class="fw-mk-sheet" style="aspect-ratio:1188 / 840;width:100%"><img class="fw-mk-sheet-img" src="data:image/png;base64,AA" alt=""/></span>')
    expect(html(createElement(MockSheet, { src: null, width: 594, height: 840, waiting: 'The page is drawn…' }))).toBe('<span class="fw-mk-sheet" style="aspect-ratio:594 / 840;height:100%"><span class="fw-mk-sheet-wait">The page is drawn…</span></span>')
    expect(html(createElement(MockSheet, { width: 297, height: 210, children: 'pair' }))).toContain('<span class="fw-mk-sheet-in">pair</span>')
  })

  it('the file row and the strip: name, its line, the end slot; 112 px pages, the shown one pressed', () => {
    expect(textOf(html(createElement(MockCap, { tile: null, name: 'look-suit-1-design.pdf', sub: 'A4 page · front and back on one page', end: '1 of 3' })))).toBe('look-suit-1-design.pdf A4 page · front and back on one page 1 of 3')
    const strip = html(createElement(MockStrip, { label: 'The pictures of the lines', children: createElement(MockThumb, { pressed: true, label: 'Line 10', onPick: () => undefined, children: 'p' }) }))
    expect(strip).toContain('role="group" aria-label="The pictures of the lines"')
    expect(strip).toContain('<button type="button" class="fw-mk-th" aria-pressed="true" aria-label="Line 10">')
  })

  it('the design’s sizes and colours, DS tokens only (no raw colour)', () => {
    const css = read('./mockup-view.css')
    for (const rule of ['width: 30px;\n  height: 36px;', 'border-radius: var(--nds-radius-3xl);', 'background-size: 14px 14px;', 'aspect-ratio: 297 / 210;', 'width: 112px;', "border-radius: 4px;\n  box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.14), 0 10px 26px rgb(var(--nds-shadow-rgb) / 0.16);"]) expect(css, rule).toContain(rule)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})

describe('the portal card: each line’s own design page on the stage (its `mockup.fileId` drawn by the page)', () => {
  const small = (url: string) => ({ small: { url, expiresAt: dayAt(1) } })
  const lineOf = (over: Partial<OrderLine> = {}): OrderLine => ({ ...orderRecord().lines[0]!, ...over })
  const MOCKUP = { name: 'look-suit-1-design.pdf', pages: 1, fileId: '0190f0e2-1111-7000-8000-00000000a001' }
  const where = (lines: readonly OrderLine[], sheets: WhereLookModel['sheets']): WhereLookModel => ({ life: 'confirmed', tone: 'emerald', head: 'Confirmed', line: 'The factory prepares the work.', cancelled: null, steps: [], next: 'The factory prints the pages and starts the work.', facts: { pieces: 3, promised: '—', open: 0 }, lines, where: null, linesHref: '/p/BRAND-ALPHA/orders/o-1?tab=lines', info: 'Where your order is.', failed: null, sheets })
  const draw = (lines: readonly OrderLine[], sheets: WhereLookModel['sheets'], locale: 'en' | 'it' = 'en') => html(createElement(WhereLook, { model: where(lines, sheets) }), locale)

  it('drawn: the page itself (never the product picture), the file’s PDF tile, its name and "A4 page"', () => {
    const out = draw([lineOf({ picture: small('https://files.example.com/product.png'), mockup: MOCKUP })], new Map([[MOCKUP.fileId, { src: 'data:image/png;base64,PAGE', width: 1188, height: 840 }]]))
    expect(out).toContain('src="data:image/png;base64,PAGE"')
    expect(out.slice(0, out.indexOf('fw-mk-cap'))).not.toContain('product.png')
    expect(out).toContain('class="fw-mk-fic is-danger"')
    expect(textOf(out)).toContain('look-suit-1-design.pdf A4 page · front and back on one page')
  })

  it('while it draws, the page says so; a page that failed (an .ai, a .psd) keeps the pair or the one picture — never an empty page', () => {
    const bare = { mockup: MOCKUP, picture: null, pictures: null }
    expect(textOf(draw([lineOf(bare)], new Map()))).toContain('The page is drawn…')
    const failed = new Map([[MOCKUP.fileId, 'failed' as const]])
    // the one picture
    const one = draw([lineOf({ ...bare, picture: small('https://files.example.com/product.png') })], failed)
    expect(one.slice(0, one.indexOf('fw-mk-cap'))).toContain('src="https://files.example.com/product.png"')
    expect(textOf(one)).not.toContain('could not be drawn')
    // the FRONT / BACK pair first
    const pair = draw([lineOf({ ...bare, picture: small('https://files.example.com/product.png'), pictures: { front: small('https://files.example.com/f.png'), back: small('https://files.example.com/b.png') } })], failed)
    expect(pair).toContain('class="fw-plk-pair"')
    expect(pair.slice(0, pair.indexOf('fw-mk-cap'))).not.toContain('product.png')
    // neither: the page says it, in both languages; the file row still names the file
    expect(textOf(draw([lineOf(bare)], failed))).toContain('This page could not be drawn.')
    expect(textOf(draw([lineOf(bare)], failed, 'it'))).toContain('Questa pagina non si può disegnare.')
    expect(textOf(draw([lineOf(bare)], failed))).toContain('look-suit-1-design.pdf')
  })

  it('the strip holds each line’s page (112 px), the shown one pressed', () => {
    const two = draw([lineOf({ id: 'l-1', mockup: MOCKUP }), lineOf({ id: 'l-2', seq: 2, mockup: { ...MOCKUP, fileId: '0190f0e2-1111-7000-8000-00000000a002' } })], new Map())
    expect(two.match(/class="fw-mk-th"/g)?.length).toBe(2)
    expect(two).toMatch(/class="fw-mk-th" aria-pressed="true"/)
  })

  // owr-s1-fx15 (end run 10 row 15): owr-s1-p1 (#2677, PORTAL H4) draws the same pages in the design window too.
  // owr-s1-f14b (CHAT 11): + while "Zoom…" shows a line's page (the same read, no new reader).
  it('the page’s read is the files’ own route, on the Overview, in the design window and in Zoom… only (no new reader)', () => {
    const hook = read('../../portal/customer/orders/mockup-sheets.ts')
    expect(hook).toContain('downloadLink(api, fileId)')
    expect(hook).not.toMatch(/api\.(post|put|patch|delete)\(/)
    // gh-s1-words (E10): the design window also draws the request's own files (the same reader, the same route).
    // A line without a design of its own shows the one they said yes to (approved-design.ts): read by the same route.
    expect(read('../../portal/customer/orders/OrderPage.tsx')).toContain(
      "    ...((tab === 'overview' || designOpen || zoomAt !== null) /* owr-s1-p1: the design window draws them too; owr-s1-f14b: and Zoom… */ && record ? linesToLookAt(record.lines, record.order.approvedDesigns).flatMap((line) => (line.mockup?.fileId ? [line.mockup.fileId] : [])) : []),",
    )
    expect(read('../../portal/customer/orders/OrderPage.tsx').match(/useMockupSheets\(/g)).toHaveLength(1)
  })
})

describe('the office card and the tiles: the design’s small parts', () => {
  it('an empty department tile draws "—" (its words kept for a screen reader); the tile’s rule and icon in the solid step', () => {
    const pattern: Department = { no: 1, name: 'Pattern', shortName: 'Pattern', tone: 'blue', icon: 'ruler' }
    const out = html(createElement(DeptStrip, { tiles: [{ dept: pattern, count: 0 }], kind: 'baskets' }))
    expect(out).toContain('<span class="fw-dept-tile-none"><span aria-hidden="true">—</span><span class="nds-vh">None here</span></span>')
    const css = read('../department/department.css')
    expect(css).toContain('border-top: 4px solid var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(css).toMatch(/\.fw-dept-tile-count \{\s*font-size: var\(--nds-font-size-xl\);/)
  })

  it('a waiting line wears the design’s line chip (white, the slate rule, 12 px semibold, the hourglass 13 px)', () => {
    const out = html(createElement(LinesWhere, { lines: [{ id: 'l-1', name: 'Race suit 1', pieces: 1, picture: null }], life: 'CONFIRMED' }))
    expect(out).toContain('class="nds-tag neutral fw-flow-lw-chip"')
    expect(textOf(out)).toContain('Waits for the print')
    // in a room under 430 px each line is a small card, its place under "Where it is" (q-order.css:38-51 `table.qstk.stack`)
    expect(out).toContain('<td data-label="Where it is">')
    expect(read('../../areas/sales/orders/record/view/overview/flow-parts.css')).toContain('@container fw-flow-lw (max-width: 430px) {')
  })

  it('in production the answer says the pieces in work and ready; the tiles get their baskets’ pictures', () => {
    const card = read('../../areas/sales/orders/record/view/overview/WhereCard.tsx')
    expect(card).toContain("{work ? ` ${f('lm.where.inWork', { count: work.count, ready: work.ready })}` : null}")
    expect(card).toContain('pictures: basketPicturesOf(model.flow?.baskets ?? null, tile.dept.no)')
    for (const locale of ['en', 'it']) {
      const words = JSON.parse(read(`../../../messages/${locale}/order-record-flow.json`)).lm.where
      expect(words.inWork_one, locale).toBeTruthy()
      expect(words.inWork_other, locale).toBeTruthy()
    }
  })
})
