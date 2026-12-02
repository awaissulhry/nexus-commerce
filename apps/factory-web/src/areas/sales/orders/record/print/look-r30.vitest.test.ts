import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { SampleCode } from './card/SampleCode'
import { designScreen as startScreen } from './fixtures'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/**
 * owr-s3-24 (look r30: the WHOLE window "Print and start the work" with real pages — SO-2026-0004 on the look copy — beside the
 * prototype's order 0107, office.js:155-166, ui.js:207-224 printedPage, v2.css:718-760): the design's two notes (lib/note, no DS
 * Banner side bar; the design-waits note's why line), the code on a page DRAWN as the design draws one (not an icon), the window's
 * room, corners, type and the page as white paper. Made-up data (./fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ruleOf = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start) + 1)
}
const modelOf = (id: string): PrintStartViewModel => startScreen.cases.find((item) => item.id === id)!.model
const body = (model: PrintStartViewModel, locale: 'en' | 'it' = 'en'): string => render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)

describe('owr-s3-24 — the two notes are the design\'s note (office.js:160, :164; base.css:196-204)', () => {
  it('the design waits: a warn note — its bold line, then "The history keeps that you went on." (both languages)', () => {
    const html = body(modelOf('design-waits'))
    expect(html).toContain('<div class="fw-note is-warn" role="note">')
    expect(html).toContain('<b class="fw-print-note-b">The customer did not approve the design yet. You can print now.</b><span class="fw-print-why">The history keeps that you went on.</span>')
    expect(body(modelOf('design-waits'), 'it')).toContain('<span class="fw-print-why">Lo storico tiene che sei andato avanti.</span>')
    expect(body(modelOf('ready'))).not.toContain('is-warn')
  })

  it('the scan code note: an info note — the bold first sentence, then the rest in one paragraph; no DS Banner for either note', () => {
    const html = body(modelOf('ready'))
    expect(html).toContain('<div class="fw-note is-info" role="note">')
    expect(html).toContain('<span class="fw-note-lead">Each piece keeps the scan code on one printed page at least.</span> Each loose sheet carries the code, so no sheet gets lost. Tap a page to drag its code or to change its size. 1 design page placed by a person.')
    const view = source('./view/PrintStartView.tsx')
    expect(view).not.toContain("<Banner tone=\"warning\" title={t('start.designWaits')} />")
    expect(view).not.toContain('<Banner tone="info" icon={<ScanLine')
  })
})

describe('owr-s3-24 — the code on a page is DRAWN (ui.js:220 qrLayer, v2.css:745 .mk-qr), white paper in both themes', () => {
  it('each page tile draws the sample code in its box, as decoration (the tile\'s button names the act); no icon', () => {
    const html = body(modelOf('ready'))
    const boxes = html.match(/<span class="fw-print-qrbox" style="[^"]*"><svg class="fw-bcard-sample" viewBox="-1 -1 23 23" aria-hidden="true">/g) ?? []
    expect(boxes).toHaveLength(3)
    expect(html).not.toContain('lucide-qr-code')
    expect(source('./view/PageThumb.tsx')).not.toContain('QrCode')
  })

  it('the sample code without a name is decoration: no role, no title; with a name it stays a named picture', () => {
    const plain = render(createElement(SampleCode, { seed: 'line-1:DESIGN' }))
    expect(plain).toMatch(/^<svg class="fw-bcard-sample" viewBox="-1 -1 23 23" aria-hidden="true"><rect /)
    expect(plain).not.toContain('<title>')
    expect(plain).not.toContain('role=')
    expect(render(createElement(SampleCode, { seed: 'so-1', label: 'A sample' }))).toContain('role="img" aria-label="A sample"><title>A sample</title>')
  })

  it('the page and its code box are white paper with dark ink, the design\'s corner and shadows (no theme colour)', () => {
    const css = source('./print.css')
    const paper = ruleOf(css, '.fw-print-paper')
    expect(paper).toContain('background: var(--nds-white);')
    expect(paper).toContain('border-radius: 4px;')
    expect(paper).toContain('box-shadow: 0 1px 2px rgb(var(--nds-shadow-rgb) / 0.14), 0 10px 26px rgb(var(--nds-shadow-rgb) / 0.16);')
    expect(paper).not.toContain('border:')
    const box = ruleOf(css, '.fw-print-qrbox')
    expect(box).toContain('background: var(--nds-white);')
    expect(box).toContain('border: 1px solid var(--nds-grey-900);')
    expect(box).toContain('color: var(--nds-grey-900);')
    expect(box).not.toContain('--nds-surface')
    expect(box).not.toContain('--nds-text')
  })
})

describe('owr-s3-24 — the window\'s room, corners and type as measured beside the design (look r30)', () => {
  it('the body: 14 px between its parts, words at 1.45 (base.css:58; the modal body\'s gap)', () => {
    const css = source('./print.css')
    expect(ruleOf(css, '.fw-pwin')).toMatch(/gap: var\(--nds-space-14\);\s*line-height: 1\.45;/)
  })

  it('a piece: 14 px corner, 10 px above and below (v2.css:754); its name 13 px; its line 12 px in the second text colour', () => {
    const css = source('./print.css')
    const set = ruleOf(css, '.fw-print-set-box')
    expect(set).toContain('margin: var(--nds-space-10) 0;')
    expect(set).toContain('border-radius: var(--nds-radius-3xl);')
    expect(ruleOf(css, '.fw-print-ps-name')).toContain('font-size: var(--nds-font-size-base);')
    expect(ruleOf(css, '.fw-print-ps-pic')).toMatch(/border-radius: var\(--nds-radius-lg\);[\s\S]*background: transparent;/)
    expect(css).toMatch(/\.fw-print-ps-head \.fw-print-mu,\s*\.fw-print-pg-name \.fw-print-mu \{\s*font-size: var\(--nds-font-size-sm\);\s*color: var\(--nds-text-2\);\s*\}/)
  })

  it('a page tile: 12 px corner, 7 px inside (v2.css:755); its name 13 px (office.js:158)', () => {
    const css = source('./print.css')
    const tile = ruleOf(css, '.fw-print-pg')
    expect(tile).toContain('gap: 7px;')
    expect(tile).toContain('border-radius: var(--nds-radius-2xl);')
    expect(ruleOf(css, '.fw-print-pg-name')).toContain('font-size: var(--nds-font-size-base);')
  })

  it('"The basket card": 12 px more above it, 6 px more below (office.js:165)', () => {
    const css = source('./print.css')
    expect(css).toContain('.fw-print-card-t { margin: var(--nds-space-12) 0 var(--nds-space-6); }')
    expect(textOf(body(modelOf('ready')))).toContain('The basket card')
  })
})
