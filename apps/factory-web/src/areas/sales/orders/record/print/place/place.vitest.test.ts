import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { PrintPreview } from '../api'
import { againFormOnlyOf, againPagesOf, againPagesWith } from '../model'
import {
  clampPlace,
  fileOfKind,
  kindFor,
  kindsOf,
  placePiecesOf,
  dragged,
  isPdfBytes,
  keyed,
  maxSizeOf,
  MIN_CODE_MM,
  mmToPx,
  pageMmOfImage,
  placeBodyOf,
  placeKeyOf,
  pxPerMmOf,
  pxToMm,
  quickPlaceOf,
  regionOf,
  resized,
  samePlace,
  savedOf,
  sized,
  startPlaceOf,
  stoppedWhy,
  usualPlaceOf,
  withSaved,
  type SavedPlace,
} from './model'

/**
 * owb-ss4b step 4.4 (design plan § 5f; settle L8; server owb-ss2b) — Place the scan code, pure: the square kept on the page and never
 * under 20 mm (the line says why it stopped), millimetres ↔ pixels, the drag, the corner, the slider, the keys, the six quick places, the
 * PUT body, and "Print this page again…" with only that page ticked. Made-up data only.
 */

const A4 = { widthMm: 210, heightMm: 297 }
const ACROSS = { widthMm: 297, heightMm: 210 }

describe('kept on the page, never under 20 mm', () => {
  it('clamp: a square that runs off an edge comes back onto the page; under 20 mm grows to 20; over the shorter side shrinks to it', () => {
    // owr-s3-25 (25A): the box holds the code AND its number under it (1.17 × its width high), so its foot stays on the page
    expect(clampPlace({ xMm: 200, yMm: 290, sizeMm: 30 }, A4)).toEqual({ xMm: 180, yMm: 261.9, sizeMm: 30 })
    expect(clampPlace({ xMm: -4, yMm: -1, sizeMm: 12 }, A4)).toEqual({ xMm: 0, yMm: 0, sizeMm: MIN_CODE_MM })
    expect(clampPlace({ xMm: 0, yMm: 0, sizeMm: 400 }, A4)).toEqual({ xMm: 0, yMm: 0, sizeMm: 71.4 }) // owr-s3-26: at most 34 % of the width (P core.js:401 QR_MAX)
    expect(maxSizeOf(ACROSS)).toBeCloseTo(297 * 0.34, 6) // owr-s3-26 (P QR_MAX 34 %); the box with its number still fits the height (owr-s3-25)
    expect(maxSizeOf({ widthMm: 297, heightMm: 100 })).toBeCloseTo(100 / 1.17, 6) // a low page: its height with the number decides
  })

  it('the line says why it stopped: under 20 mm · the edge · bigger than the page', () => {
    expect(stoppedWhy({ xMm: 10, yMm: 10, sizeMm: 15 }, A4)).toEqual({ key: 'place.why.min', params: { min: 20 } })
    expect(stoppedWhy({ xMm: 195, yMm: 10, sizeMm: 20 }, A4)).toEqual({ key: 'place.why.edge' })
    expect(stoppedWhy({ xMm: 10, yMm: -1, sizeMm: 20 }, A4)).toEqual({ key: 'place.why.edge' })
    expect(stoppedWhy({ xMm: 0, yMm: 0, sizeMm: 300 }, A4)).toEqual({ key: 'place.why.max' })
    expect(stoppedWhy({ xMm: 10, yMm: 10, sizeMm: 20 }, A4)).toBeNull()
  })

  // owr-s3-24 (the design's numbers, prototype core.js:403-405 qrSpot / qrOf): top right at 12.5 % of the width, 2.6 % of the width from
  // the side, 13.5 % of the height from the top — 37 mm on an A4 across, 26 mm on an upright one; a measurement page bottom right at 17 %.
  it('the usual place: the design\'s — top right, 12.5 % of the page\'s width (37 mm across, 26 mm upright); a measurement page bottom right, 17 %; an image\'s size by its shape', () => {
    expect(usualPlaceOf(A4)).toEqual({ xMm: 178.3, yMm: 40.1, sizeMm: 26.3 })
    expect(usualPlaceOf(ACROSS)).toEqual({ xMm: 252.2, yMm: 28.4, sizeMm: 37.1 })
    expect(usualPlaceOf(A4, 'MEASUREMENTS')).toEqual({ xMm: 168.8, yMm: 221.1, sizeMm: 35.7 }) // owr-s3-25: its number under it
    // never under 20 mm: a small page keeps the floor's smallest code
    expect(usualPlaceOf({ widthMm: 100, heightMm: 150 }).sizeMm).toBe(20)
    expect(pageMmOfImage(1000, 1414)).toEqual({ widthMm: (297 * 1000) / 1414, heightMm: 297 })
    expect(pageMmOfImage(1414, 1000)).toEqual({ widthMm: 297, heightMm: (297 * 1000) / 1414 })
  })
})

describe('millimetres ↔ pixels, the drag, the corner, the slider, the keys', () => {
  it('mm ↔ px by the page as drawn (630 px wide for 210 mm = 3 px a mm)', () => {
    const pxPerMm = pxPerMmOf(A4, 630)
    expect(pxPerMm).toBe(3)
    expect(mmToPx(20, pxPerMm)).toBe(60)
    expect(pxToMm(60, pxPerMm)).toBe(20)
    expect(pxToMm(10, 0)).toBe(0)
  })

  it('a drag moves by the pixels in mm and stops at the edge (with why)', () => {
    const start = { xMm: 100, yMm: 100, sizeMm: 20 }
    expect(dragged(start, 30, -15, 3, A4)).toEqual({ place: { xMm: 110, yMm: 95, sizeMm: 20 }, why: null })
    expect(dragged(start, 600, 0, 3, A4)).toEqual({ place: { xMm: 190, yMm: 100, sizeMm: 20 }, why: { key: 'place.why.edge' } })
  })

  it('the corner: the larger pull resizes, the top left stays; never under 20 mm (with why)', () => {
    const start = { xMm: 10, yMm: 10, sizeMm: 30 }
    expect(resized(start, 30, 6, 3, A4)).toEqual({ place: { xMm: 10, yMm: 10, sizeMm: 40 }, why: null })
    expect(resized(start, -60, 0, 3, A4)).toEqual({ place: { xMm: 10, yMm: 10, sizeMm: 20 }, why: { key: 'place.why.min', params: { min: 20 } } })
    // Bigger near the edge: the square moves back onto the page.
    expect(sized({ xMm: 180, yMm: 10, sizeMm: 20 }, 40, A4).place).toEqual({ xMm: 170, yMm: 10, sizeMm: 40 })
  })

  it('the keys: arrows 1 mm, Shift + arrows 5 mm, + / − the size; with ⌘, Ctrl or Alt: nothing', () => {
    expect(placeKeyOf({ key: 'ArrowRight', shiftKey: false })).toEqual({ kind: 'move', dxMm: 1, dyMm: 0 })
    expect(placeKeyOf({ key: 'ArrowUp', shiftKey: true })).toEqual({ kind: 'move', dxMm: 0, dyMm: -5 })
    expect(placeKeyOf({ key: '+', shiftKey: false })).toEqual({ kind: 'size', dMm: 1 })
    expect(placeKeyOf({ key: '-', shiftKey: true })).toEqual({ kind: 'size', dMm: -5 })
    expect(placeKeyOf({ key: 'ArrowLeft', shiftKey: false, metaKey: true })).toBeNull()
    expect(placeKeyOf({ key: 'a', shiftKey: false })).toBeNull()
    expect(keyed({ xMm: 0, yMm: 0, sizeMm: 20 }, { kind: 'move', dxMm: -1, dyMm: 0 }, A4)).toEqual({ place: { xMm: 0, yMm: 0, sizeMm: 20 }, why: { key: 'place.why.edge' } })
    expect(keyed({ xMm: 0, yMm: 0, sizeMm: 20 }, { kind: 'size', dMm: -1 }, A4).why).toEqual({ key: 'place.why.min', params: { min: 20 } })
  })

  // owr-s3-24: the design's margins (prototype core.js:403 qrSpot): 2.6 % of the width from the side, 13.5 % of the height from the top,
  // 11.5 % from the bottom.
  it('six quick places at the code\'s size, at the design\'s margins (the middle centred)', () => {
    expect(quickPlaceOf('TOP_LEFT', 20, A4)).toEqual({ xMm: 5.5, yMm: 40.1, sizeMm: 20 })
    expect(quickPlaceOf('TOP_MIDDLE', 20, A4)).toEqual({ xMm: 95, yMm: 40.1, sizeMm: 20 })
    expect(quickPlaceOf('BOTTOM_RIGHT', 30, A4)).toEqual({ xMm: 174.5, yMm: 227.7, sizeMm: 30 }) // owr-s3-25: the box's foot (its number) 11.5 % above the bottom
    expect(quickPlaceOf('BOTTOM_LEFT', 5, A4)).toEqual({ xMm: 5.5, yMm: 239.4, sizeMm: 20 })
  })
})

describe('the save', () => {
  const row = (page: number, over: Partial<SavedPlace> = {}): SavedPlace => ({ salesOrderLineId: 'line-1', fileId: 'file-1', page, xMm: 10, yMm: 10, sizeMm: 25, version: 2, placedAt: '2026-11-28T09:00:00.000Z', placedBy: { name: 'Dina Designer' }, ...over })

  it('the body: the file, the page, the square and the page\'s sides in mm (2 decimals), the version of a saved place', () => {
    expect(placeBodyOf({ fileId: 'file-1', page: 2, place: { xMm: 12.345, yMm: 8, sizeMm: 24 }, pageMm: { widthMm: 210.0016, heightMm: 297.0001 }, saved: null })).toEqual({ fileId: 'file-1', page: 2, xMm: 12.3, yMm: 8, sizeMm: 24, pageWidthMm: 210, pageHeightMm: 297 })
    expect(placeBodyOf({ fileId: 'file-1', page: 1, place: { xMm: 10, yMm: 10, sizeMm: 25 }, pageMm: A4, saved: { version: 2 } }).version).toBe(2)
    // A square off the page is never sent: the body is clamped.
    expect(placeBodyOf({ fileId: 'file-1', page: 1, place: { xMm: 205, yMm: 0, sizeMm: 10 }, pageMm: A4, saved: null })).toMatchObject({ xMm: 190, sizeMm: 20 })
  })

  it('the saved place of a page; it starts there, else at the usual place; a save puts its row in place', () => {
    const rows = [row(1), row(2, { xMm: 50 })]
    expect(savedOf(rows, 'line-1', 'file-1', 2)?.xMm).toBe(50)
    expect(savedOf(rows, 'line-1', 'file-2', 1)).toBeNull()
    expect(startPlaceOf(row(1), A4)).toEqual({ xMm: 10, yMm: 10, sizeMm: 25 })
    expect(startPlaceOf(null, A4)).toEqual({ xMm: 178.3, yMm: 40.1, sizeMm: 26.3 }) // owr-s3-24: the design's usual place
    expect(withSaved(rows, row(2, { xMm: 60, version: 3 })).map((entry) => [entry.page, entry.xMm])).toEqual([[1, 10], [2, 60]])
  })

  it('owb-ss-lm2c — the place saves by itself only when it moved (to a tenth of a mm); its word is where its middle stands', () => {
    expect(samePlace({ xMm: 10, yMm: 10, sizeMm: 25 }, row(1))).toBe(true)
    expect(samePlace({ xMm: 10.04, yMm: 10, sizeMm: 25 }, row(1))).toBe(true)
    expect(samePlace({ xMm: 11, yMm: 10, sizeMm: 25 }, row(1))).toBe(false)
    expect(regionOf(usualPlaceOf(A4), A4)).toBe('TOP_RIGHT')
    expect(regionOf(quickPlaceOf('BOTTOM_LEFT', 30, ACROSS), ACROSS)).toBe('BOTTOM_LEFT')
    expect(regionOf(quickPlaceOf('TOP_MIDDLE', 20, A4), A4)).toBe('TOP_MIDDLE')
  })

  it('a PDF is told by its first bytes', () => {
    expect(isPdfBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(true)
    expect(isPdfBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false)
    expect(isPdfBytes(new Uint8Array([0x25]))).toBe(false)
  })
})

describe('"Print this page again…": only that page ticked', () => {
  const pieces: PrintPreview['pages'] = [
    { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'file-1', pageCount: null, placed: true, contentType: 'application/pdf', measurement: null },
    { salesOrderLineId: 'line-2', label: 'Gloves', fileId: 'file-2', pageCount: null, placed: false, contentType: 'image/png', measurement: null },
  ]
  it('the page asked for joins the pages offered when the preview did not count it; only it is ticked, no card', () => {
    const pages = againPagesWith(againPagesOf(pieces), pieces, { salesOrderLineId: 'line-1', page: 2 })
    expect(pages.map((page) => page.key)).toEqual(['line-1:1', 'line-1:2', 'line-2:1'])
    const form = againFormOnlyOf(pages, { salesOrderLineId: 'line-1', page: 2 })
    expect([...form.pages]).toEqual(['line-1:2'])
    expect(form.cards.size).toBe(0)
    expect(form.reason).toBeNull()
    expect(againPagesWith(againPagesOf(pieces), pieces, null).map((page) => page.key)).toEqual(['line-1:1', 'line-2:1'])
    expect([...againFormOnlyOf(pages, { salesOrderLineId: 'line-9', page: 1 }).pages]).toEqual([])
  })
})

describe('owr-s3-6 (COVERAGE O2; prototype ui.js qrModal): the measurement page in Place the scan code', () => {
  const design = [
    { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'file-1', contentType: 'application/pdf' },
    { salesOrderLineId: 'line-2', label: 'Gloves', fileId: 'file-2', contentType: 'image/png' },
  ]
  const sheets = [
    { salesOrderLineId: 'line-1', label: 'Race suit', fileId: 'sheet-1', contentType: 'image/jpeg' },
    { salesOrderLineId: 'line-3', label: 'Made to measure', fileId: 'sheet-3', contentType: 'application/pdf' },
  ]
  it('the pieces: each line with its design page and its measurement page; a line with only a measurement sheet joins last', () => {
    const pieces = placePiecesOf(design, sheets)
    expect(pieces.map((piece) => [piece.salesOrderLineId, kindsOf(piece)])).toEqual([
      ['line-1', ['DESIGN', 'MEASUREMENTS']],
      ['line-2', ['DESIGN']],
      ['line-3', ['MEASUREMENTS']],
    ])
    expect(fileOfKind(pieces[0]!, 'MEASUREMENTS')).toEqual({ fileId: 'sheet-1', contentType: 'image/jpeg' })
    expect(fileOfKind(pieces[1]!, 'MEASUREMENTS')).toBeNull()
    // the switch asks a page the piece has not: its first page
    expect(kindFor(pieces[1]!, 'MEASUREMENTS')).toBe('DESIGN')
    expect(kindFor(pieces[2]!, 'DESIGN')).toBe('MEASUREMENTS')
    expect(placePiecesOf(design, [])).toHaveLength(2) // a reader without the measurements right: design pages only
  })

  it('the usual place on a measurement page is bottom right (at the top it lay over the numbers); a saved place stays', () => {
    const a4 = { widthMm: 210, heightMm: 297 }
    // owr-s3-24 (the design's numbers, prototype core.js:405 qrOf): bottom right at 17 % of the width, 11.5 % of the height from the bottom
    expect(usualPlaceOf(a4, 'MEASUREMENTS')).toEqual({ xMm: 168.8, yMm: 221.1, sizeMm: 35.7 })
    expect(usualPlaceOf(a4)).toEqual({ xMm: 178.3, yMm: 40.1, sizeMm: 26.3 })
    expect(startPlaceOf(null, a4, 'MEASUREMENTS')).toEqual({ xMm: 168.8, yMm: 221.1, sizeMm: 35.7 })
    expect(startPlaceOf({ xMm: 20, yMm: 30, sizeMm: 25 }, a4, 'MEASUREMENTS')).toEqual({ xMm: 20, yMm: 30, sizeMm: 25 })
  })

  it('the window saves a measurement page through its own route and offers the switch', () => {
    const container = readFileSync(new URL('../PlaceScanCodeWindow.tsx', import.meta.url), 'utf8')
    for (const part of ['saveMeasurementPlacement(api', 'measurementPlacements', 'onPageKind', "kind === 'MEASUREMENTS' ? measurePlacements : placements"]) expect(container, part).toContain(part)
    const view = readFileSync(new URL('./view/PlaceScanCodeView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('SegmentedControl')
    expect(view).toContain("t('place.whichPage')")
  })
})

describe('owr-s3-26 (look W2-O2; prototype ui.js:254 qrModal) — the head as the design', () => {
  it('the scan mark in the head and the switch Design page · Measurement page IN the head (the frame\'s head slot), not above the page', () => {
    const view = readFileSync(new URL('./view/PlaceScanCodeView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('icon={ScanLine} tone="slate" headChip={model.state === \'ready\' ? <PageKinds model={model} actions={actions} /> : null}')
    const ready = view.slice(view.indexOf('function Ready('), view.indexOf('function Stage('))
    expect(ready).not.toContain('SegmentedControl')
    // P v2.css:749 `.mbody.qrp{background:sunken}`: the whole body is the sunken ground
    expect(readFileSync(new URL('../print.css', import.meta.url), 'utf8')).toContain('.nds-modal > .nds-modal-b:has(> .fw-wsh-body > .fw-pwin > .fw-place) {\n  background: var(--nds-surface-sunken);')
  })
  it('Print again\'s chips are the design\'s pills (P v2.css:696 `.pchip` 30 high, :854 the why chips 34)', () => {
    const css = readFileSync(new URL('../print.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-pwin .nds-fchip.fw-print-pchip {\n  height: 30px;')
    expect(css).toContain('.fw-pwin .nds-fchip.fw-print-pchip.is-why {\n  height: 34px;')
    const again = readFileSync(new URL('../view/PrintAgainView.tsx', import.meta.url), 'utf8')
    expect(again.match(/className="fw-print-pchip/g)?.length).toBe(6)
  })
  it('the code is at most 34 % of the page\'s width (P core.js:401 QR_MAX), and the line says so', () => {
    expect(maxSizeOf(A4)).toBeCloseTo(210 * 0.34, 6)
    expect(stoppedWhy({ xMm: 0, yMm: 0, sizeMm: 80 }, A4)).toEqual({ key: 'place.why.max' })
  })
})
