import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../messages/en/floor-board.json'
import it_ from '../../../messages/it/floor-board.json'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { floorChainSchema } from '../chains/api'
import { chainBundleOf, chainNameOf, chainPlaceOf, plusOf } from '../chains/model'
import { ChainView } from '../chains/view/ChainView'
import { floorBoardSchema, type FloorBoardCard } from './api'
import { cardSubOf } from './model'
import { FloorBoardView } from './view/BoardView'

/**
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 26, 31) — the server's new fields on the floor: a Board card says what the basket is
 * made of after the customer's CODE ("SEED-C1 · Black"; "Leather not decided" when it names nothing), and a chain carries each lot's
 * pieces and one bundle's pieces and its ORDER (subject, life): "0 / 12", "+12", "· bundles of 12", the order's subject as the name
 * and the step it is at as its life chip. Every field is optional: an older answer reads as before. Made-up data only.
 */

const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
const card = (extra: Partial<FloorBoardCard> = {}): FloorBoardCard => ({ bundleId: 'bundle-1', code: 'B-0405', picture: null, customerCode: 'SEED-C1', customer: { code: 'SEED-C1' }, step: { operationId: 'op-3', department: dept(3, 'Patch & print', 'pink') }, state: 'WORKING', flags: { first: false, late: false, problem: null }, team: null, worker: null, ...extra })
const draw = (element: ReturnType<typeof createElement>, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-board']) }, element))

describe('a Board card says what the basket is made of (look row 26)', () => {
  it('"code · material"; the prototype\'s "Leather not decided" when the read names none; the code alone from an older read', () => {
    expect(cardSubOf(card({ material: 'Black' }), en.row.leatherNone)).toBe('SEED-C1 · Black')
    expect(cardSubOf(card({ material: '  Kangaroo ' }), en.row.leatherNone)).toBe('SEED-C1 · Kangaroo')
    expect(cardSubOf(card({ material: null }), en.row.leatherNone)).toBe('SEED-C1 · Leather not decided')
    expect(cardSubOf(card({ material: '  ' }), en.row.leatherNone)).toBe('SEED-C1 · Leather not decided')
    expect(cardSubOf(card(), en.row.leatherNone)).toBe('SEED-C1')
    expect(cardSubOf(card({ customerCode: null, customer: null, material: 'Black' }), en.row.leatherNone)).toBe('Black')
    expect(it_.row.leatherNone).toBe('Pelle non decisa')
  })

  it('the answer parses with and without it; the PC card draws it after the code (never a customer name)', () => {
    const board = floorBoardSchema.parse({ columns: [{ department: dept(3, 'Patch & print', 'pink'), baskets: [card({ material: 'Black' }), card({ bundleId: 'bundle-2', code: 'B-0406', material: null })] }], readyToShip: [] })
    expect(board.columns[0]!.baskets.map((entry) => entry.material)).toEqual(['Black', null])
    expect(floorBoardSchema.parse({ columns: [{ department: dept(3, 'Patch & print', 'pink'), baskets: [card()] }], readyToShip: [] }).columns[0]!.baskets[0]!.material).toBeUndefined()
    const html = draw(createElement(FloorBoardView, { model: { leader: true, scope: 'floor', chip: 'dept-3', board, state: 'ready', online: true, readAt: 0 }, onAction: () => undefined }))
    const pc = html.slice(html.indexOf('fw-fb-bcard'))
    expect(pc).toContain('SEED-C1 · Black')
    expect(pc).toContain('SEED-C1 · Leather not decided')
  })
})

describe('a chain carries its quantities and its order (look row 31)', () => {
  const answer = {
    line: { id: 'line-1', name: 'Line 1 (A1)' },
    customerCodes: ['SEED-C4'],
    order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', subject: 'Team wear — hoodies and T-shirts', life: 'IN_PRODUCTION' },
    steps: [
      { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 36, slowest: false },
      { operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 24, slowest: true },
      { operationId: 'op-sew', name: 'Sew the body', department: dept(4, 'Stitching', 'cyan'), waiting: 0, done: 0, slowest: false },
    ],
    lots: [
      { workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 0 }, { operationId: 'op-sew', done: 0, waiting: 12 }] },
      { workOrderSizeId: 'cell-m', model: 'HOODIE', size: 'M', quantity: 24, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 24, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 12 }, { operationId: 'op-sew', done: 0, waiting: 0 }] },
    ],
  }
  const view = (chain = floorChainSchema.parse(answer), step = 'op-sew') =>
    draw(createElement(ChainView, { model: { lineId: 'line-1', chain, step, state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined }))

  it('one bundle of the chain: the size every lot shares; none or different sizes: null; a lot with no bundle yet reads null', () => {
    const chain = floorChainSchema.parse(answer)
    expect(chainBundleOf(chain)).toBe(12)
    expect(chainBundleOf({ lots: [{ ...chain.lots[0]!, bundleSize: 12 }, { ...chain.lots[1]!, bundleSize: 10 }] })).toBeNull()
    expect(chainBundleOf({ lots: [{ ...chain.lots[0]!, bundleSize: null }] })).toBeNull()
    const noBundle = floorChainSchema.parse({ ...answer, lots: [{ ...answer.lots[0]!, bundleSize: null }] })
    expect(noBundle.lots[0]!.bundleSize).toBeNull()
    expect(plusOf(noBundle.lots[0]!)).toBeNull()
  })

  it('the name is the order\'s subject (else the line\'s); its life chip is the step it is at while it is made, else none', () => {
    const chain = floorChainSchema.parse(answer)
    expect(chainNameOf(chain)).toBe('Team wear — hoodies and T-shirts')
    expect(chainNameOf({ ...chain, order: { ...chain.order!, subject: null } })).toBe('Line 1 (A1)')
    expect(chainNameOf({ ...chain, order: null })).toBe('Line 1 (A1)')
    // 36 pieces: Cut the panels has all 36, Print the logo 24 → the chain is at Print the logo.
    expect(chainPlaceOf(chain)?.operationId).toBe('op-print')
    expect(chainPlaceOf({ ...chain, steps: chain.steps.map((entry) => ({ ...entry, done: 36 })) })?.operationId).toBe('op-sew')
    // owr-s5-17 (look row W-8 (1)): Confirmed with its work on the chain is made on it too; past the chain (Ready to ship): none.
    expect(chainPlaceOf({ ...chain, order: { ...chain.order!, life: 'CONFIRMED' } })?.operationId).toBe('op-print')
    expect(chainPlaceOf({ ...chain, order: { ...chain.order!, life: 'READY_TO_SHIP' } })).toBeNull()
    expect(chainPlaceOf({ ...chain, order: null })).toBeNull()
    expect(chainPlaceOf({ ...chain, lots: [] })).toBeNull()
  })

  it('the head: the customer\'s CODE, "subject · 36 pieces", the life chip, "· bundles of 12"; a lot "0 / 12" and +12 / −12', () => {
    const html = view()
    const head = ['SEED-C4', 'Team wear — hoodies and T-shirts · 36 pieces', 'Print the logo', 'One chain · 1 model · 2 size lots · bundles of 12'].map((word) => html.indexOf(word))
    expect(head.every((at) => at > 0)).toBe(true)
    expect([...head].sort((a, b) => a - b)).toEqual(head)
    expect(html).toMatch(/fw-fc-hero fw-dept-tone-pink/)
    expect(html).toMatch(/\/ (<!-- -->)?12/)
    expect(html).toMatch(/\/ (<!-- -->)?24/)
    expect(html).toContain('+12')
    expect(html).toContain('−12')
    expect(html).not.toContain(en.chain.plusBundle)
  })

  it('an older answer (no order, no quantities): the line\'s name, no chip, no "bundles of", "+ a bundle"', () => {
    const older = floorChainSchema.parse({ line: answer.line, steps: answer.steps, lots: answer.lots.map((lot) => ({ workOrderSizeId: lot.workOrderSizeId, model: lot.model, size: lot.size, perStep: lot.perStep })) })
    const html = view(older)
    expect(html).toContain('Line 1 (A1)')
    expect(html).not.toContain('bundles of')
    expect(html).not.toMatch(/fw-fc-hero fw-dept-tone/)
    expect(html).toContain(en.chain.plusBundle)
    expect(it_.chain.bundles).toBe('fasci da {count}')
  })
})
