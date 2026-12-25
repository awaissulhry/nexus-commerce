import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import type { Department } from '../../../../../../lib/department/model'
import { render, textOf } from '../../../../../../lib/record-thread/parts/testing'
import { designScreen as startScreen } from '../fixtures'
import { PrintStartReady, type PrintStartViewModel } from '../view/PrintStartView'
import { BasketCardPrint } from './BasketCardPrint'
import { SAMPLE_CODE_EYES, SAMPLE_CODE_SIDE, SampleCode, sampleCodeCellsOf } from './SampleCode'

/**
 * owr-s3-23 (look S2 round 7, row M-3: P-1 … P-7; prototype office.js:155-166 modal 'cards', ui.js:287-291 basketCardPrint, core.js:178
 * qrSVG, v2.css:247-255 `.cardprint`) — "Print and start the work": the basket card as the design draws it (white paper in light and
 * dark, its corner, shadow and type, the step tiles in the solid tone), the sample's drawn code, the window's two 13 px lines, and no
 * sample card while no card prints. Written, not run (Owner rule: checks at the end). Made-up data (../fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
const ruleOf = (css: string, selector: string): string => {
  const start = css.indexOf(`${selector} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start) + 1)
}
const modelOf = (id: string): PrintStartViewModel => startScreen.cases.find((item) => item.id === id)!.model
const body = (model: PrintStartViewModel, locale: 'en' | 'it' = 'en'): string => render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)

const STEPS: Department[] = [
  { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', nameUr: 'کٹنگ' },
  { no: 5, tone: 'purple', icon: 'shield-check', name: 'Quality', shortName: 'Quality' },
]

describe('the name under a step', () => {
  it('Urdu in its own direction, else Italian, else none', () => {
    const step = { no: 2, tone: 'orange' as const, icon: 'scissors', name: 'Cutting', shortName: 'Cutting' }
    const card = (steps: Department[]) => render(createElement(BasketCardPrint, { code: null, basketNo: 'B-0405', label: '', customerCode: '', due: null, picture: null, steps, routeLabel: 'Route' }))
    expect(card([{ ...step, nameUr: 'کٹنگ' }])).toContain('<bdi class="fw-bcard-ur" dir="rtl" lang="ur">کٹنگ</bdi>')
    expect(card([{ ...step, nameIt: 'Taglio' }])).toContain('<span class="fw-bcard-it" lang="it">Taglio</span>')
    expect(card([step])).not.toMatch(/fw-bcard-(ur|it)"/)
  })
})

describe('owr-s3-23 P-6 — the sample card\'s code is DRAWN as the design draws one (core.js:178 qrSVG)', () => {
  it('21 × 21 cells, three corner eyes of 7; the other cells from the seed — one seed, one picture; no cell inside an eye', () => {
    expect(SAMPLE_CODE_SIDE).toBe(21)
    expect(SAMPLE_CODE_EYES).toEqual([
      [0, 0],
      [14, 0],
      [0, 14],
    ])
    const cells = sampleCodeCellsOf('so-1')
    expect(sampleCodeCellsOf('so-1')).toEqual(cells)
    expect(sampleCodeCellsOf('so-2')).not.toEqual(cells)
    for (const [x, y] of cells) {
      expect(x >= 0 && x < 21 && y >= 0 && y < 21, `${x}:${y}`).toBe(true)
      expect(SAMPLE_CODE_EYES.some(([ex, ey]) => x >= ex && x < ex + 7 && y >= ey && y < ey + 7), `${x}:${y}`).toBe(false)
    }
    expect(new Set(cells.map(([x, y]) => `${x}:${y}`)).size).toBe(cells.length)
  })

  it('the prototype\'s own hash and cut: "B-0431" (the design\'s sample basket) draws the design\'s picture of it', () => {
    // read off the prototype (node, js/core.js qrSVG('B-0431')): 147 dark cells outside the eyes, these six first
    const cells = sampleCodeCellsOf('B-0431')
    expect(cells).toHaveLength(147)
    expect(cells.slice(0, 6)).toEqual([
      [8, 0],
      [10, 0],
      [13, 0],
      [7, 1],
      [11, 1],
      [12, 1],
    ])
    expect(sampleCodeCellsOf('so-1')).toHaveLength(145)
    expect(sampleCodeCellsOf('order-100')).toHaveLength(143)
  })

  it('as drawn: one picture named in words, white under dark cells, the three eyes; colours by class only (no colour in the markup)', () => {
    const html = render(createElement(SampleCode, { seed: 'so-1', label: 'Each basket gets its own scan code at the print' }))
    expect(html).toMatch(/^<svg class="fw-bcard-sample" viewBox="-1 -1 23 23" role="img" aria-label="Each basket gets its own scan code at the print"><title>Each basket gets its own scan code at the print<\/title><rect class="fw-bcard-sample-paper" x="-1" y="-1" width="23" height="23"><\/rect><path class="fw-bcard-sample-ink" d="M8 0h1v1h-1zM9 0h1v1h-1z/)
    expect(html.match(/<g>/g)).toHaveLength(3)
    expect(html).toContain('<g><rect class="fw-bcard-sample-ink" x="14" y="0" width="7" height="7"></rect><rect class="fw-bcard-sample-paper" x="15" y="1" width="5" height="5"></rect><rect class="fw-bcard-sample-ink" x="16" y="2" width="3" height="3"></rect></g>')
    expect(html).not.toMatch(/fill=|stroke=|style=|#[0-9a-fA-F]{3,8}\b/)
    const css = uncommented(source('./basket-card.css'))
    expect(css).toContain('.fw-bcard-sample { color: var(--nds-grey-900); shape-rendering: crispEdges; }')
    expect(css).toContain('.fw-bcard-sample-paper { fill: var(--nds-white); }')
    expect(css).toContain('.fw-bcard-sample-ink { fill: currentColor; }')
    // the card's code box sizes a drawn code as it sizes a real one: 104 px, 84 in a narrow room (v2.css:248, :1061)
    expect(css).toMatch(/\.fw-bcard-code > img,\s*\.fw-bcard-code > svg \{ width: 100%; height: 100%;/)
  })
})

describe('owr-s3-23 P-3 … P-5 — the basket card (v2.css:247-255 `.cardprint`)', () => {
  const css = uncommented(source('./basket-card.css'))
  const tokens = source('../../../../../../../../../packages/ui/src/styles/tokens.css')

  it('P-5: WHITE paper in light and dark — the DS\'s primitive steps, which no theme restates; no surface or text token on the card', () => {
    const card = ruleOf(css, '.fw-bcard')
    expect(card).toContain('background: var(--nds-white);')
    expect(card).toContain('color: var(--nds-grey-900);')
    expect(card).toContain('border: 1px solid var(--nds-grey-300);')
    expect(css).not.toMatch(/var\(--nds-(surface|text|bg)[a-z0-9-]*\)/)
    // each of them is written ONCE in the tokens (the light root); the dark block gives it no second value
    for (const [token, value] of [
      ['--nds-white', '#ffffff'],
      ['--nds-grey-100', '#eef1f5'],
      ['--nds-grey-200', '#d8dde4'],
      ['--nds-grey-300', '#c2c9d3'],
      ['--nds-grey-700', '#3a4452'],
      ['--nds-grey-900', '#1c2530'],
    ] as const) {
      expect(tokens.match(new RegExp(`${token}:`, 'g')), token).toHaveLength(1)
      expect(tokens, token).toContain(`${token}: ${value};`)
    }
    expect(tokens.indexOf('\n.dark,')).toBeGreaterThan(0)
    expect(tokens.slice(tokens.indexOf('\n.dark,'))).not.toMatch(/--nds-(white|grey-(100|200|300|700|900)):/)
  })

  it('P-3: the corner 10, the design\'s soft shadow, the line under the number 13 px, the code + due line 14 px bold at 1.2', () => {
    const card = ruleOf(css, '.fw-bcard')
    expect(card).toContain('border-radius: var(--nds-radius-xl);')
    expect(card).toContain('box-shadow: 0 2px 8px rgb(var(--nds-shadow-rgb) / 0.12);')
    expect(card).not.toContain('--nds-shadow-card')
    expect(tokens).toContain('--nds-radius-xl: 10px;')
    expect(tokens).toContain('--nds-shadow-rgb: 20 28 38;')
    expect(css).toContain('.fw-bcard-l { font-size: var(--nds-font-size-base); color: var(--nds-grey-700); overflow-wrap: anywhere; }')
    expect(ruleOf(css, '.fw-bcard-c')).toMatch(/margin-top: var\(--nds-space-2\);\s*font-family: var\(--nds-font-mono\);\s*font-size: var\(--nds-font-size-md-minus\);\s*font-weight: var\(--nds-font-weight-bold\);\s*line-height: 1\.2;/)
    expect(tokens).toContain('--nds-font-size-base: 13px;')
    expect(tokens).toContain('--nds-font-size-md-minus: 14px;')
    // the picture's tile (v2.css:251, :62): its ground and line of the paper, a 12 px corner
    expect(ruleOf(css, '.fw-bcard-pic')).toMatch(/background: var\(--nds-grey-100\);\s*border: 1px solid var\(--fw-bcard-line\);\s*border-radius: var\(--nds-radius-2xl\);/)
    expect(card).toContain('--fw-bcard-line: var(--nds-grey-200);')
  })

  it('P-4: a step tile — the foot rule AND the icon in the department\'s SOLID tone (light and dark), 10.5 px, an 8 px corner, the paper\'s thin line', () => {
    const step = ruleOf(css, '.fw-bcard-step')
    expect(step).toMatch(/border: 1px solid var\(--fw-bcard-line\);\s*border-bottom: 4px solid var\(--fw-dept-solid, var\(--fw-dept-fg\)\);\s*border-radius: var\(--nds-radius-lg\);\s*background: var\(--nds-white\);\s*color: var\(--nds-grey-900\);\s*font-size: var\(--nds-font-size-micro-plus\);\s*font-weight: var\(--nds-font-weight-bold\);/)
    expect(css).toContain('.fw-bcard-icon { width: 16px; height: 16px; color: var(--fw-dept-solid, var(--fw-dept-fg)); flex: none; }')
    expect(css).toMatch(/\.fw-bcard-dot \{[^}]*background: var\(--fw-dept-solid, var\(--fw-dept-fg\)\); \}/)
    expect(css).not.toContain('--fw-dept-rule')
    expect(tokens).toContain('--nds-font-size-micro-plus: 10.5px;')
    expect(tokens).toContain('--nds-radius-lg: 8px;')
    // the card loads the tone classes' variables and their solid step itself (S4's table: the design's `--t-solid`, light and dark)
    const part = source('./BasketCardPrint.tsx')
    expect(part).toContain("import '../../../../../../lib/department/department.css'\nimport '../../../../../../lib/dept-solid/dept-solid.css'\nimport './basket-card.css'")
    const solid = uncommented(source('../../../../../../lib/dept-solid/dept-solid.css'))
    expect(solid).toMatch(/\.fw-dept-tone-orange \{\s*--fw-dept-solid: var\(--nds-grid-tone-orange-solid\);/)
    expect(solid).toMatch(/:root\.dark \[class\*='fw-dept-tone-'\] \{\s*--fw-dept-solid: var\(--fw-dept-rule\);/)
  })

  it('the print sheet\'s card keeps its own look: the sheet\'s thin line, the page\'s colours and line height — only the tiles\' tone follows', () => {
    const paper = ruleOf(css, '.fw-bcard--paper')
    expect(paper).toContain('--fw-bcard-line: var(--nds-border-subtle);')
    expect(paper).toMatch(/border: 0;\s*border-radius: 0;\s*box-shadow: none;\s*background: transparent;\s*color: inherit;/)
    expect(css).toContain('.fw-bcard--paper .fw-bcard-l { font-size: 8pt; color: inherit; }')
    expect(css).toContain('.fw-bcard--paper .fw-bcard-c { margin-top: 0.5mm; font-size: 8.5pt; line-height: inherit; }')
    expect(css).toMatch(/\.fw-bcard--paper \.fw-bcard-step \{[^}]*background: transparent; color: inherit; font-size: 6\.5pt; \}/)
    expect(css.indexOf('.fw-bcard--paper {')).toBeGreaterThan(css.indexOf('.fw-bcard-step {'))
  })

  it('no raw colour: tokens only (the one rgb() is the DS shadow colour with the design\'s strength)', () => {
    expect(css.replace('rgb(var(--nds-shadow-rgb) / 0.12)', '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('as drawn: the code, the number, the line, the customer CODE · due; a tile a step in its tone; no picture box with no picture', () => {
    const html = render(createElement(BasketCardPrint, { code: createElement(SampleCode, { seed: 'so-1', label: 'A sample' }), basketNo: 'Basket 1', label: 'Race suit', customerCode: 'C-ALPHA', due: 'due 15/12/2026', picture: null, steps: STEPS, routeLabel: 'The steps of this basket' }))
    expect(html).toMatch(/^<div class="fw-bcard"><div class="fw-bcard-code"><svg class="fw-bcard-sample"/)
    expect(html).toContain('<div class="fw-bcard-no">Basket 1</div><div class="fw-bcard-l">Race suit</div><div class="fw-bcard-c">C-ALPHA · due 15/12/2026</div>')
    expect(html).not.toContain('fw-bcard-pic')
    expect(html).toContain('<ol class="fw-bcard-route" style="--fw-bcard-n:2" aria-label="The steps of this basket">')
    expect(html).toContain('<li class="fw-bcard-step fw-dept-tone-orange">')
    expect(html).toContain('<li class="fw-bcard-step fw-dept-tone-purple">')
    expect(textOf(html)).toContain('2 Cutting کٹنگ 5 Quality')
    expect(render(createElement(BasketCardPrint, { code: null, basketNo: 'B-0405', label: 'Race suit', customerCode: 'C-ALPHA', due: null, picture: null, steps: [], routeLabel: 'x', paper: true }))).toMatch(/^<div class="fw-bcard fw-bcard--paper">/)
  })
})

describe('owr-s3-23 P-1, P-2 — the window\'s own lines at the design\'s 13 px (office.js:161, :165)', () => {
  const css = uncommented(source('../print.css'))

  it('the sentence of what prints and a part\'s title are 13 px; Print again\'s "Printed again before" stays the design\'s small 12 px', () => {
    expect(css).toContain('.fw-print-sum { margin: 0; font-size: var(--nds-font-size-base); color: var(--nds-text); overflow-wrap: anywhere; }')
    expect(ruleOf(css, '.fw-print-h3')).toMatch(/margin: 0;\s*padding: 0;\s*font-size: var\(--nds-font-size-base\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text\);/)
    expect(css).toContain('.fw-print-before > .fw-print-h3 { font-size: var(--nds-font-size-sm); }')
    expect(css.indexOf('.fw-print-before > .fw-print-h3 {')).toBeGreaterThan(css.indexOf('.fw-print-h3 {'))
    expect(source('../view/PrintAgainView.tsx')).toContain('<div className="fw-print-before">\n          <div className="fw-print-h3">{t(\'again.before\')}</div>')
  })

  it('the dashed box with the icon is gone from the sheet and from the view', () => {
    expect(source('../print.css')).not.toContain('fw-print-sample-code')
    const view = source('../view/PrintStartView.tsx')
    expect(view).not.toContain('fw-print-sample-code')
    expect(view).not.toContain('QrCode')
    expect(view).toContain("code={<SampleCode seed={preview.orderId} label={t('start.card.codeLater')} />}")
  })
})

describe('owr-s3-23 P-6, P-7 — the window\'s body as drawn (the frame is a portal: the body is drawn alone)', () => {
  it('cards print: "The basket card" and ONE sample — a drawn code named in words, the word "Basket 1", the customer CODE and the due day', () => {
    const html = body(modelOf('ready'))
    expect(textOf(html)).toContain('3 pages on 3 sheets and 13 basket cards print.')
    expect(html).toContain('<h3 class="fw-print-h3 fw-print-card-t">The basket card</h3><div class="fw-bcard">')
    expect(html.match(/<div class="fw-bcard">/g)).toHaveLength(1)
    const card = html.slice(html.indexOf('<div class="fw-bcard">'))
    expect(card).toMatch(/^<div class="fw-bcard"><div class="fw-bcard-code"><svg class="fw-bcard-sample" viewBox="-1 -1 23 23" role="img" aria-label="Each basket gets its own scan code at the print">/)
    expect(card).not.toContain('lucide-qr-code')
    expect(card).toContain('<div class="fw-bcard-no">Basket 1</div><div class="fw-bcard-l">Race suit</div><div class="fw-bcard-c">C-ALPHA · due ')
    expect(card.match(/<li class="fw-bcard-step fw-dept-tone-/g)).toHaveLength(6)
    const italian = body(modelOf('ready'), 'it')
    expect(italian).toContain('<h3 class="fw-print-h3 fw-print-card-t">Il cartellino del cesto</h3><div class="fw-bcard">')
    expect(italian).toContain('aria-label="Ogni cesto riceve il suo codice alla stampa"')
    expect(italian).toContain('<div class="fw-bcard-no">Cesto 1</div>')
  })

  it('ONE card prints: the sample still stands', () => {
    const ready = modelOf('ready')
    const one: PrintStartViewModel = { ...ready, preview: { ...ready.preview!, baskets: { count: 1, lines: [{ salesOrderLineId: 'line-2', label: 'Gloves', baskets: 1 }] } } }
    const html = body(one)
    expect(textOf(html)).toContain('and 1 basket card print.')
    expect(html.match(/<div class="fw-bcard">/g)).toHaveLength(1)
  })

  it('P-7 (honest UI): "0 basket cards" — no title "The basket card", no sample card, no sample word; the sentence and the no-page line stay', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = body(modelOf('no-cards'), locale)
      expect(html, locale).not.toContain('fw-bcard')
      expect(html, locale).not.toContain('fw-print-h3')
      expect(html, locale).not.toContain('<svg class="fw-bcard-sample"')
    }
    const text = textOf(body(modelOf('no-cards')))
    expect(text).toBe('Nothing prints: this starts the work. No piece of this order has a design page yet.')
    expect(text).not.toContain('The basket card')
    expect(text).not.toContain('Basket 1')
    // (the words without their tags: a tag's end leaves a space before the full stop)
    expect(textOf(body(modelOf('no-cards'), 'it'))).toMatch(/^Non si stampa niente: così inizia il lavoro\./)
  })

  it('a site that prints its cards at cutting: the title and its one line, no sample (as before)', () => {
    const html = body(modelOf('at-cutting'))
    expect(html).toContain('<h3 class="fw-print-h3 fw-print-card-t">The basket card</h3><p class="fw-print-mu">Basket cards print at cutting on this site</p>')
    // owr-s3-24: no card (the page tiles draw their codes with the sample's own picture, `fw-bcard-sample`, so the pin names the card)
    expect(html).not.toContain('<div class="fw-bcard')
  })

  it('the view: the title stands in the two branches that draw something under it, and the last branch draws nothing', () => {
    const view = source('../view/PrintStartView.tsx')
    // owr-s3-24: the title carries the design's room above and below it (office.js:165 `margin:12px 0 6px`): fw-print-card-t.
    expect(view.match(/<h3 className="fw-print-h3 fw-print-card-t">\{t\('start\.card\.title'\)\}<\/h3>/g)).toHaveLength(2)
    expect(view).toMatch(/\{sum\.cards === null \? \(\s*<>\s*<h3 className="fw-print-h3 fw-print-card-t">\{t\('start\.card\.title'\)\}<\/h3>\s*<p className="fw-print-mu">\{t\('start\.cardsAtCutting'\)\}<\/p>\s*<\/>\s*\) : sum\.cards > 0 \? \(/)
    expect(view).toMatch(/routeLabel=\{t\('start\.card\.route'\)\}\s*\/>\s*<\/>\s*\) : null\}/)
  })

  it('every case of the window\'s body in both languages: no key left on the screen', () => {
    for (const item of startScreen.cases) {
      if (item.model.state !== 'ready' || !item.model.preview) continue
      for (const locale of ['en', 'it'] as const) expect(textOf(body(item.model, locale)), `${item.id} ${locale}`).not.toMatch(/\b(start|place|sheet|again|problem)\.[A-Za-z]/)
    }
  })
})
