import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { chainSchema } from './api'
import { chainFacts, chainPicturesOf, chainPlaceOf, chainToneOf } from './model'
import { ChainsView } from './view/ChainsView'

/**
 * owb-fl-lm14 (S5 LM, the closing fix; LF look/S5.md row 30; P/lines.js chainHead `orderPics(o, 84)` + `.herocard t-<lifeTone>`,
 * chainMatrix `pic(…, 34)`; P v2.css `.hero h2`, `.chip`, `.herocard`) — the office's Chains: the head card draws the chain's model
 * pictures (84 × 105) in place of the route icon and a lot row its picture (34 px); the card's top edge and a soft wash are the order's
 * life colour (Confirmed: emerald; made on the chain: the step's), by tokens only; the name 24 px, the life chip 12 px. Made-up data.
 */

const css = readFileSync(new URL('./chains.css', import.meta.url), 'utf8')
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}
const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
const answer = {
  line: { id: 'line-1', code: 'L1', name: 'Line 1 (A1)' },
  order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', customerName: 'Northline Track Days Example', subject: 'Team wear — hoodies and T-shirts', life: 'CONFIRMED' as const },
  pictures: [
    { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' },
    { fileId: 'file-t', src: 'https://files.example.com/tee.jpg' },
    { fileId: 'file-x', src: null },
  ],
  steps: [
    { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 36, slowest: false },
    { operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 24, slowest: true },
  ],
  lots: [
    { workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 0 }], picture: { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' } },
    { workOrderSizeId: 'cell-m', model: 'TEE', size: 'M', quantity: 24, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 24, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 12 }], picture: { fileId: 'file-x', src: null } },
  ],
}
const view = (raw: unknown) =>
  renderToString(
    createElement(
      I18nProvider,
      { locale: 'en', messages: messagesFor('en', ['production-chains']) },
      createElement(ChainsView, { model: { lines: [{ id: 'line-1', code: 'L1', name: 'Line 1 (A1)' }], lineId: 'line-1', chain: chainSchema.parse(raw), state: 'ready', problem: null }, onLine: () => undefined, onRetry: () => undefined }),
    ),
  )
const hero = (html: string) => html.slice(html.indexOf('<section class="fw-chains-hero'), html.indexOf('</section>'))

describe('row 30: the office chain draws the pictures the server sends', () => {
  it('reads the pictures with an address (one with none is no picture) and each lot\'s; an older answer reads none', () => {
    const chain = chainSchema.parse(answer)
    expect(chainPicturesOf(chain).map((picture) => picture.fileId)).toEqual(['file-h', 'file-t'])
    expect(chain.lots[0]!.picture).toEqual({ fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' })
    expect(chain.lots[1]!.picture).toBeNull()
    const older = chainSchema.parse({ ...answer, pictures: undefined, lots: answer.lots.map(({ picture: _picture, ...lot }) => lot) })
    expect(chainPicturesOf(older)).toEqual([])
    expect(older.lots[0]!.picture).toBeUndefined()
  })

  it('the head card: the model pictures in place of the route icon, then the words; a lot its picture first', () => {
    const html = view(answer)
    const head = hero(html)
    expect(head).toContain('data-pictures="true"')
    expect(head).toContain('class="fw-chains-pics"')
    expect(head.match(/class="fw-rpic fw-rpic-board"/g)).toHaveLength(2)
    expect(head).toContain('src="https://files.example.com/hoodie.jpg"')
    expect(head).toContain('src="https://files.example.com/tee.jpg"')
    expect(head).not.toContain('fw-chains-hero-icon')
    expect(head).not.toContain('file-x')
    expect(head.indexOf('fw-chains-pics')).toBeLessThan(head.indexOf('SEED-SO-0105'))
    // The lot with a picture draws it (34 px) before its model. Pin moved (owr-s5-20 step 11b, W-8 (2b), to the new truth): the lot
    // with none draws the picture part's shirt mark (as the floor's lots), never the words alone.
    const lots = html.slice(html.indexOf('<tbody'))
    const first = lots.slice(0, lots.indexOf('</tr>'))
    expect(first).toMatch(/fw-chains-lotrow"><span class="fw-rpic fw-rpic-line"/)
    expect(first.indexOf('fw-rpic')).toBeLessThan(first.indexOf('HOODIE'))
    const second = lots.slice(lots.indexOf('</tr>'))
    expect(second.slice(0, second.indexOf('</th>'))).toContain('fw-rpic fw-rpic-line fw-rpic-none')
    expect(second.slice(0, second.indexOf('</th>'))).toContain('lucide-shirt')
  })

  // owr-s5-17 (look row W-8 (1); P/ui.js orderPics: garment pictures): no picture, the garment sign — never the chain's route sign.
  it('no picture at all: the garment sign, the card not marked for pictures', () => {
    const head = hero(view({ ...answer, pictures: [] }))
    expect(head).toMatch(/fw-chains-hero-icon" aria-hidden="true"><svg[^>]*lucide-shirt/)
    expect(head).not.toMatch(/fw-chains-hero-icon" aria-hidden="true"><svg[^>]*lucide-route/)
    expect(head).not.toContain('data-pictures')
  })

  it('the sizes: the head pictures 84 × 105, rounded 12 px, at the top of the card; a lot\'s 34 px', () => {
    const pics = rule('.fw-chains-pics .fw-rpic')
    for (const part of ['--fw-rpic-size: 84px;', 'height: calc(var(--fw-rpic-size) * 1.25);', 'border-radius: var(--nds-radius-2xl);']) expect(pics, part).toContain(part)
    expect(rule('.fw-chains-hero[data-pictures]')).toContain('align-items: flex-start;')
    expect(rule('.fw-chains-pics')).toContain('gap: var(--nds-space-8);')
    expect(rule('.fw-chains-hero')).toContain('gap: var(--nds-space-18);')
    expect(rule('.fw-chains-lotrow .fw-rpic')).toContain('--fw-rpic-size: 34px;')
  })
})

describe('row 30: the head card wears the order\'s life colour (edge + wash), the name 24 px, the chip 12 px', () => {
  it('the colour: made on the chain the step it is at; else the life\'s (lib/order-life-tone, P lifeTone); no order: none', () => {
    const chain = chainSchema.parse(answer)
    expect(chainToneOf(chain, null)).toBe('emerald')
    const made = chainSchema.parse({ ...answer, order: { ...answer.order, life: 'IN_PRODUCTION' } })
    expect(chainToneOf(made, chainPlaceOf(made, chainFacts(made).pieces))).toBe('pink')
    expect(chainToneOf(made, null)).toBe('emerald')
    expect(chainToneOf({ order: null }, null)).toBeNull()
    // The table itself: lib/order-life-tone (its own test).
  })

  // owr-s5-17 (look row W-8 (1)): Confirmed with its work on the chain is made on it — the step's colour and chip, as in production;
  // an order past the chain (Ready to ship) keeps the life colour (emerald, never the default blue) and the shared StateChip.
  it('Confirmed on the chain: the step\'s colour and chip; Ready to ship: emerald and the shared StateChip', () => {
    const head = hero(view(answer))
    expect(head).toMatch(/^<section class="fw-chains-hero fw-dept-tone-pink" data-tone=""/)
    expect(head).toMatch(/fw-dept-chip fw-chains-life fw-dept-tone-pink/)
    expect(head).not.toContain('data-life="CONFIRMED"')
    const ready = hero(view({ ...answer, order: { ...answer.order, life: 'READY_TO_SHIP' } }))
    expect(ready).toMatch(/^<section class="fw-chains-hero fw-dept-tone-emerald" data-tone=""/)
    expect(ready).toContain('data-life="READY_TO_SHIP"')
    const made = hero(view({ ...answer, order: { ...answer.order, life: 'IN_PRODUCTION' } }))
    expect(made).toMatch(/^<section class="fw-chains-hero fw-dept-tone-pink" data-tone=""/)
    const none = hero(view({ ...answer, order: null }))
    expect(none).toMatch(/^<section class="fw-chains-hero" data-pictures/)
  })

  it('the edge and the 120 px wash by tokens only; the name 24 px; both chips 12 px and 24 px high', () => {
    const toned = rule('.fw-chains-hero[data-tone]')
    expect(toned).toContain('border-top-color: var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(toned).toContain('background: linear-gradient(180deg, color-mix(in srgb, var(--fw-dept-bg) 55%, var(--nds-surface)) 0, var(--nds-surface) 120px);')
    const name = rule('.fw-chains-hero-name')
    expect(name).toContain('font-size: 24px;')
    expect(name).not.toContain('--nds-font-size-2xl')
    const chips = rule('.fw-chains-hero-row > .nds-pill.fw-sheet-st')
    expect(css).toContain('.fw-chains-hero-row > .fw-dept-chip.fw-chains-life,\n.fw-chains-hero-row > .nds-pill.fw-sheet-st {')
    expect(chips).toContain('font-size: var(--nds-font-size-sm);')
    expect(chips).toContain('min-height: 24px;')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(readFileSync(new URL('./view/ChainsView.tsx', import.meta.url), 'utf8')).not.toMatch(/#[0-9a-f]{6}\b/i)
  })

  it('the head card rounded 12 px; made on the chain, the chip\'s route icon in the step\'s SOLID disc (18 px, a white 11 px icon)', () => {
    expect(rule('.fw-chains-hero')).toContain('border-radius: var(--nds-radius-2xl);')
    const made = hero(view({ ...answer, order: { ...answer.order, life: 'IN_PRODUCTION' } }))
    expect(made).toMatch(/fw-dept-chip fw-chains-life fw-dept-tone-pink"><span class="fw-dept-dot" aria-hidden="true"><svg[^>]*lucide-route/)
    const chip = rule('.fw-chains-hero-row > .fw-dept-chip.fw-chains-life')
    expect(chip).toContain('gap: var(--nds-space-6);')
    expect(chip).toContain('padding: var(--nds-space-2) var(--nds-space-10) var(--nds-space-2) var(--nds-space-3);')
    const dot = rule('.fw-chains-life .fw-dept-dot')
    for (const part of ['width: 18px;', 'height: 18px;', 'border-radius: var(--nds-radius-full);', 'background: var(--fw-dept-solid, var(--fw-dept-fg));', 'color: var(--fw-dept-on, var(--nds-surface));']) expect(dot, part).toContain(part)
    expect(rule('.fw-chains-life .fw-dept-dot > svg')).toContain('width: 11px;')
  })
})
