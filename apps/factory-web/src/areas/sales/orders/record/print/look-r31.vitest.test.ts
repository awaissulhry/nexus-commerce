import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../../lib/record-thread/parts/testing'
import { mockPagesOf } from '../overview/mockup'
import { SampleCode } from './card/SampleCode'
import { DEMO_GARMENT } from './demo-pages'
import { designScreen as startScreen } from './fixtures'
import type { PrintPreview } from './api'
import { againPagesOf, startPiecesOf } from './model'
import { boxHeightOf, clampPlace, maxSizeOf, placePiecesOf, stoppedWhy } from './place/model'
import { codeBoxOf } from './sheet/model'
import { CodeBox } from './view/CodeBox'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/**
 * owr-s3-25 (the Owner's yes of 2026-12-02 02:59 — 25A the number under each scan code, 26A the garment picture on each piece and on the
 * basket card; prototype ui.js:220 qrLayer, :289 basketCardPrint `basketPic`, office.js:163 `itemPic`, core.js:400 `qrH` × 1.17): the
 * code's box holds the code AND its number, in the window, Place the scan code and on the paper, and the place rule keeps that box on the
 * page; the window's piece and its sample card show the garment, else the design page. Made-up data (./fixtures.ts, ./demo-pages.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ruleOf = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start) + 1)
}
const modelOf = (id: string): PrintStartViewModel => startScreen.cases.find((item) => item.id === id)!.model
const body = (model: PrintStartViewModel, locale: 'en' | 'it' = 'en'): string => render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)
/** A data URL as React writes it in an attribute (its apostrophes escaped). */
const inAttribute = (url: string): string => url.replace(/'/g, '&#x27;')

describe('owr-s3-25 25A — the code\'s box is the code and its number under it, 1.17 × as high as wide', () => {
  it('the place rule keeps the WHOLE box on the page (the number too); the biggest code fits the page\'s height with its number', () => {
    const a4 = { widthMm: 210, heightMm: 297 }
    const across = { widthMm: 297, heightMm: 210 }
    expect(boxHeightOf(20)).toBeCloseTo(23.4, 6)
    expect(maxSizeOf(across)).toBeCloseTo(297 * 0.34, 6) // owr-s3-26: 34 % of the width (P QR_MAX); a low page: its height decides
    expect(maxSizeOf({ widthMm: 297, heightMm: 100 })).toBeCloseTo(100 / 1.17, 6)
    const low = clampPlace({ xMm: 10, yMm: 290, sizeMm: 30 }, a4)
    expect(low.yMm + boxHeightOf(low.sizeMm)).toBeLessThanOrEqual(297)
    expect(stoppedWhy({ xMm: 10, yMm: 270, sizeMm: 25 }, a4)).toEqual({ key: 'place.why.edge' }) // 270 + 29.25 > 297
    expect(stoppedWhy({ xMm: 10, yMm: 267, sizeMm: 25 }, a4)).toBeNull()
    const box = codeBoxOf({ xMm: 0, yMm: 0, sizeMm: 30 }, a4)
    expect(box.height).toBeCloseTo(((30 * 1.17) / 297) * 100, 6)
  })

  it('every read\'s page carries its number into the pieces: the window, Print again, Place the scan code, the Overview\'s thumbs', () => {
    const pages: PrintPreview['pages'] = [
      { salesOrderLineId: 'l1', label: 'Race suit', fileId: 'f1', pageCount: null, placed: false, contentType: 'image/png', measurement: { fileId: 'm1', contentType: 'image/png' }, workOrderNumber: null, codeNumber: 'SO-2026-0101-1', picture: { fileId: 'p1', contentType: 'image/png' } },
      { salesOrderLineId: 'l2', label: 'Gloves', fileId: 'f2', pageCount: null, placed: false, contentType: 'image/png', measurement: null, workOrderNumber: 'WO-2026-0042', codeNumber: 'WO-2026-0042', picture: null },
    ]
    expect(startPiecesOf(pages).map((piece) => [piece.codeNumber, piece.picture?.fileId ?? null])).toEqual([['SO-2026-0101-1', 'p1'], ['WO-2026-0042', null]])
    expect(againPagesOf(pages).map((page) => [page.kind, page.codeNumber])).toEqual([['DESIGN', 'SO-2026-0101-1'], ['MEASUREMENTS', 'SO-2026-0101-1'], ['DESIGN', 'WO-2026-0042']])
    const read = [{ salesOrderLineId: 'l1', label: 'Race suit', fileId: 'f1', contentType: 'image/png', codeNumber: 'SO-2026-0101-1' }]
    expect(placePiecesOf(read, []).map((piece) => piece.codeNumber)).toEqual(['SO-2026-0101-1'])
    expect(mockPagesOf({ pages: read.map((page) => ({ ...page, workOrderNumber: null })) }, [{ id: 'l1' }]).map((page) => page.codeNumber)).toEqual(['SO-2026-0101-1'])
    // An older read without the number: nothing is written under the code (never a made-up number).
    expect(startPiecesOf([{ ...pages[1]!, codeNumber: undefined }]).map((piece) => piece.codeNumber)).toEqual([''])
  })

  it('the window\'s page tiles write each page\'s number under its code, in the design\'s box', () => {
    const html = body(modelOf('ready'))
    expect(html.match(/<b class="fw-print-qrbox-no" style="--fw-code-chars:14">SO-2026-0101-1<\/b>/g)).toHaveLength(2) // the race suit's design page and measurement page
    expect(html.match(/<b class="fw-print-qrbox-no" style="--fw-code-chars:12">WO-2026-0042<\/b>/g)).toHaveLength(1)
  })

  it('the box: the code, then its number; on paper a printed edge; no number: no number line', () => {
    const tile = render(createElement(CodeBox, { box: { left: 1, top: 2, width: 10, height: 15 }, number: 'WO-2026-0042', children: createElement(SampleCode, { seed: 'x' }) }))
    expect(tile).toMatch(/^<span class="fw-print-qrbox" style="left:1%;top:2%;width:10%;height:15%"><span class="fw-print-qrbox-in"><svg class="fw-bcard-sample"[^]*<\/svg><b class="fw-print-qrbox-no" style="--fw-code-chars:12">WO-2026-0042<\/b><\/span><\/span>$/)
    expect(render(createElement(CodeBox, { box: { left: 0, top: 0, width: 10, height: 15 }, number: 'WO-1', paper: true, children: null }))).toContain('class="fw-print-qrbox fw-print-qrbox--paper"')
    expect(render(createElement(CodeBox, { box: { left: 0, top: 0, width: 10, height: 15 }, number: '', children: null }))).not.toContain('fw-print-qrbox-no')
    const css = source('./code-box.css')
    expect(ruleOf(css, '.fw-print-qrbox')).toMatch(/container-type: inline-size;[\s\S]*background: var\(--nds-white\);[\s\S]*border: 1px solid var\(--nds-grey-900\);/)
    expect(ruleOf(css, '.fw-print-qrbox-in')).toMatch(/gap: 2\.5cqw;\s*padding: 7\.6cqw 7\.6cqw 5cqw;/)
    expect(ruleOf(css, '.fw-print-qrbox-no')).toContain('font-size: min(10.4cqw, calc(132cqw / var(--fw-code-chars, 12)));')
  })

  it('the paper prints the work order\'s number under its code; Place the scan code draws the same box with its number', () => {
    const sheet = source('./sheet/view/PrintSheetView.tsx')
    expect(sheet).toContain('<CodeBox box={codeBoxOf(codePlaceOf(page.placement, pageMm, page.measurements ? \'MEASUREMENTS\' : \'DESIGN\'), pageMm)} number={page.workOrderNumber} paper>')
    const place = source('./place/view/PlaceScanCodeView.tsx')
    expect(place).toContain('height: `${(boxHeightOf(place.sizeMm) / drawn.heightMm) * 100}%`')
    expect(place).toMatch(/<CodeBoxInside number=\{number\}>\s*<SampleCode seed=\{seed\} \/>\s*<\/CodeBoxInside>/)
    expect(place).not.toContain('QrCode')
  })
})

describe('owr-s3-25 26A — the garment picture on each piece and on the sample basket card; none: the design page', () => {
  it('a piece with a garment picture shows it; one without shows its design page; the sample card shows the first piece\'s garment', () => {
    const html = body(modelOf('ready'))
    const pics = [...html.matchAll(/<span class="fw-print-ps-pic"><img src="([^"]*)"/g)].map((match) => match[1])
    expect(pics).toHaveLength(2)
    expect(pics[0]).toBe(inAttribute(DEMO_GARMENT))
    expect(pics[1]).not.toBe(inAttribute(DEMO_GARMENT))
    expect(html).toContain(`<div class="fw-bcard-pic"><img src="${inAttribute(DEMO_GARMENT)}" alt=""/></div>`)
  })

  it('the window draws each piece\'s garment picture with its pages (one read of the file, as the pages)', () => {
    const window = source('./PrintStartWindow.tsx')
    expect(window).toContain('...(piece.picture ? [{ fileId: piece.picture.fileId, contentType: piece.picture.contentType, page: 1 }] : [])')
  })
})
