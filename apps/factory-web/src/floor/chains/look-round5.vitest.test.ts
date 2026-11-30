import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { floorChainSchema } from './api'
import { chainPlaceOf, chainToneOf } from './model'
import { ChainView } from './view/ChainView'

/**
 * owb-fl-lm14 (S5 LM, the closing fix; LF look/S5.md row 31; P/lines.js chainHead `orderPics(o, 84)` + `.herocard t-<lifeTone>`,
 * chainSteps `pic(…, 72)`; P v2.css `.hero h2`, `.fl .small`, `.fl .chip`, `.herocard`) — a chain on the floor: the head's pictures
 * 84 × 105 and a lot's 72 px (still only through the floor's basket picture), the customer's code, the facts and the life chip 13 px,
 * the name 24 px, and the card's top edge + a soft wash in the order's life colour (an order not yet made: its colour, never the
 * default blue), by tokens only. Made-up data.
 */

const sheet = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}
const pictures = sheet('./chain-pictures.css')
const board = sheet('../board/board.css')
const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
const answer = {
  line: { id: 'line-1', name: 'Line 1 (A1)' },
  customerCodes: ['SEED-C4'],
  order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', subject: 'Team wear — hoodies and T-shirts', life: 'CONFIRMED' as const },
  pictures: [
    { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' },
    { fileId: 'file-t', src: 'https://files.example.com/tee.jpg' },
  ],
  steps: [
    { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 36, slowest: false },
    { operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 24, slowest: true },
  ],
  lots: [
    { workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 0 }], picture: { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' } },
    { workOrderSizeId: 'cell-m', model: 'TEE', size: 'M', quantity: 24, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 24, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 12 }], picture: { fileId: 'file-t', src: 'https://files.example.com/tee.jpg' } },
  ],
}
const view = (raw: unknown) =>
  renderToString(
    createElement(
      I18nProvider,
      { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) },
      createElement(ChainView, { model: { lineId: 'line-1', chain: floorChainSchema.parse(raw), step: 'op-print', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined }),
    ),
  )
const hero = (html: string) => html.slice(html.indexOf('<section class="fw-fc-hero'), html.indexOf('</section>'))

describe('row 31: the floor chain\'s head card wears the order\'s life colour', () => {
  it('the colour: made on the chain the step it is at; else the life\'s (lib/order-life-tone, P lifeTone); no order: none', () => {
    // owr-s5-17 (look row W-8 (1)): Confirmed with its work on the chain is made on it (the step's colour); past the chain: emerald.
    const chain = floorChainSchema.parse(answer)
    expect(chainToneOf(chain, chainPlaceOf(chain))).toBe('pink')
    const ready = floorChainSchema.parse({ ...answer, order: { ...answer.order, life: 'READY_TO_SHIP' } })
    expect(chainToneOf(ready, chainPlaceOf(ready))).toBe('emerald')
    const made = floorChainSchema.parse({ ...answer, order: { ...answer.order, life: 'IN_PRODUCTION' } })
    expect(chainToneOf(made, chainPlaceOf(made))).toBe('pink')
    expect(chainToneOf(floorChainSchema.parse({ ...answer, order: { ...answer.order, life: 'SENT' } }), null)).toBe('blue')
    expect(chainToneOf(floorChainSchema.parse({ ...answer, order: null }), null)).toBeNull()
    // The table itself: lib/order-life-tone (its own test).
  })

  it('Confirmed or in production (made on the chain): the step\'s; Ready to ship: emerald, not the default blue; no order: the plain card', () => {
    expect(hero(view(answer))).toMatch(/^<section class="fw-fc-hero fw-dept-tone-pink" data-pictures="true" data-tone=""/)
    expect(hero(view({ ...answer, order: { ...answer.order, life: 'READY_TO_SHIP' } }))).toMatch(/^<section class="fw-fc-hero fw-dept-tone-emerald" data-pictures="true" data-tone=""/)
    expect(hero(view({ ...answer, order: { ...answer.order, life: 'IN_PRODUCTION' } }))).toMatch(/^<section class="fw-fc-hero fw-dept-tone-pink" data-pictures="true" data-tone=""/)
    const none = hero(view({ ...answer, order: null }))
    expect(none).toMatch(/^<section class="fw-fc-hero" data-pictures="true"/)
    expect(none).not.toContain('data-tone')
  })

  it('the edge and the 120 px wash by tokens only (no raw colour in the files)', () => {
    const toned = rule(pictures, '.fw-fc-hero[data-tone]')
    expect(toned).toContain('border-top-color: var(--fw-dept-solid, var(--fw-dept-fg));')
    expect(toned).toContain('background: linear-gradient(180deg, color-mix(in srgb, var(--fw-dept-bg) 55%, var(--nds-surface)) 0, var(--nds-surface) 120px);')
    expect(pictures).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(sheet('./view/ChainView.tsx')).not.toMatch(/#[0-9a-f]{6}\b/i)
  })
})

describe('row 31: the sizes of the floor chain\'s head and lots', () => {
  it('the head\'s pictures 84 × 105 rounded 12 px, 18 px above the words; a lot\'s 72 px — both still the floor\'s basket picture', () => {
    const head = rule(pictures, '.fw-fc-pics .fw-rpic')
    for (const part of ['--fw-rpic-size: 84px;', 'height: calc(var(--fw-rpic-size) * 1.25);', 'border-radius: var(--nds-radius-2xl);']) expect(head, part).toContain(part)
    expect(rule(pictures, '.fw-fc-hero[data-pictures]')).toContain('gap: var(--nds-space-18);')
    const lot = rule(pictures, '.fw-fc-lotpic .fw-rpic')
    expect(lot).toContain('--fw-rpic-size: 72px;')
    expect(lot).toContain('border-radius: var(--nds-radius-2xl);')
    const html = view(answer)
    expect(hero(html).match(/class="fw-rpic fw-rpic-board"/g)).toHaveLength(2)
    expect(html.match(/fw-fc-lotpic"><span class="fw-rpic fw-rpic-board"/g)).toHaveLength(2)
    const source = sheet('./view/ChainView.tsx')
    expect(source).not.toContain('record-picture')
    expect(source.match(/<BasketPic\b/g)).toHaveLength(2)
  })

  it('the customer\'s code, the facts and the chip 13 px; the name 24 px on a 1.45 line', () => {
    expect(rule(pictures, '.fw-fc-cust')).toContain('font-size: var(--nds-font-size-base);')
    expect(rule(board, '.fw-fc-hero-facts')).toContain('font-size: var(--nds-font-size-base);')
    const name = rule(board, '.fw-fc-hero-name')
    expect(name).toContain('font-size: 24px;')
    expect(name).toContain('line-height: 1.45;')
    expect(rule(pictures, '.fw-fc-hero-row > .fw-ld-chip.fw-fc-life')).toContain('font-size: var(--nds-font-size-base);')
    expect(rule(pictures, '.fw-fc-hero-row > .nds-pill.fw-sheet-st')).toContain('font-size: var(--nds-font-size-base);')
    // The words of the head: the code, the name, the chip, the facts on ONE line of words (the facts are one span).
    const head = hero(view(answer))
    // owr-s5-17 (look row W-8 (1)): Confirmed on the chain wears the step it is at ("Print the logo"), as the prototype's chip.
    const order = ['SEED-C4', 'Team wear — hoodies and T-shirts · 36 pieces', 'Print the logo', 'One chain · 2 models · 2 size lots · bundles of 12'].map((word) => head.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
})
