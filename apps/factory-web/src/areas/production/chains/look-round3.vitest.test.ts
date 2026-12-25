import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import baskets from '../../../../messages/en/production-baskets.json'
import basketsIt from '../../../../messages/it/production-baskets.json'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { basketSchema, boardSchema } from '../baskets/api'
import { board, card } from '../baskets/fixtures'
import { cardWhoOf, leatherWordOf } from '../baskets/model'
import { BasketCard } from '../baskets/view/BasketCard'
import { chainSchema } from './api'
import { chainCodeLineOf, chainFacts, chainNameOf, chainPlaceOf } from './model'
import { ChainsView } from './view/ChainsView'

/**
 * owb-fl-lm11 (S5 LM round 3; LF look/S5.md rows 28, 29, 30) — the server's new fields in the office: the board card says the customer
 * and what the basket is made of ("Seed Racing Example · Black"; "Leather not decided" when it names nothing), the basket window's facts
 * and card the leather (its big line the label only), and the chain's head the ORDER ("SEED-SO-… · SEED-C4", its subject · pieces, its
 * life chip) with each lot's "done / pieces" and "bundles of n". Every field is optional: an older answer reads as before. Made-up data.
 */

const drawOffice = (element: ReturnType<typeof createElement>, namespaces: string[], locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, namespaces) }, element))

describe('the office board card says what the basket is made of (look row 28)', () => {
  it('"customer · material"; "Leather not decided" when the read names none; the customer alone from an older read', () => {
    expect(cardWhoOf(card({ material: 'Black' }), baskets.card.leatherNone)).toBe('Seed Racing Example · Black')
    expect(cardWhoOf(card({ material: null }), baskets.card.leatherNone)).toBe('Seed Racing Example · Leather not decided')
    expect(cardWhoOf(card({ material: ' ' }), baskets.card.leatherNone)).toBe('Seed Racing Example · Leather not decided')
    expect(cardWhoOf(card(), baskets.card.leatherNone)).toBe('Seed Racing Example')
    // A person not allowed that customer reads its code, then the material.
    expect(cardWhoOf(card({ customer: { code: 'SEED', name: null }, material: 'Black' }), baskets.card.leatherNone)).toBe('SEED · Black')
    expect(basketsIt.card.leatherNone).toBe('Pelle non decisa')
  })

  it('the answer parses with and without it; the card draws it after the customer', () => {
    const answer = boardSchema.parse({ ...board, columns: [{ department: board.columns[1]!.department, baskets: [{ ...card(), material: 'Black' }] }] })
    const one = answer.columns[0]!.baskets[0]!
    expect(one.material).toBe('Black')
    expect(boardSchema.parse(board).columns[1]!.baskets[0]!.material).toBeUndefined()
    const html = drawOffice(createElement(BasketCard, { card: one, ready: false, onOpen: () => undefined }), ['production-baskets'])
    expect(html).toContain('Seed Racing Example · Black')
  })
})

describe('the basket window\'s leather (look row 29)', () => {
  it('the read\'s material; the prototype\'s words when it names none; nothing from an older read', () => {
    expect(leatherWordOf('Black', baskets.window.leatherNone)).toBe('Black')
    expect(leatherWordOf(null, baskets.window.leatherNone)).toBe('Leather not decided yet')
    expect(leatherWordOf('', baskets.window.cardLeatherNone)).toBe('Leather: not decided yet')
    expect(leatherWordOf(undefined, baskets.window.leatherNone)).toBeNull()
    const read = basketSchema.parse({ basket: { id: 'bundle-0431', code: 'B-0431', workOrderId: 'wo-1', words: { size: '50', colour: 'Black', label: 'Race suit No. 19', leather: null } }, route: { steps: [] } })
    expect(read.basket.words?.leather).toBeNull()
  })
})

describe('the office chain\'s head says its order (look row 30)', () => {
  const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
  const answer = {
    line: { id: 'line-1', code: 'L1', name: 'Line 1 (A1)' },
    order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', subject: 'Team wear — hoodies and T-shirts', life: 'IN_PRODUCTION' },
    steps: [
      { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 36, slowest: false },
      { operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 24, slowest: true },
    ],
    lots: [
      { workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 0 }] },
      { workOrderSizeId: 'cell-m', model: 'HOODIE', size: 'M', quantity: 24, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 24, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 12 }] },
    ],
  }
  const view = (chain = chainSchema.parse(answer)) =>
    drawOffice(createElement(ChainsView, { model: { lines: [{ id: 'line-1', code: 'L1', name: 'Line 1 (A1)' }], lineId: 'line-1', chain, state: 'ready', problem: null }, onLine: () => undefined, onRetry: () => undefined }), ['production-chains'])

  it('the small line "number · customer CODE", the subject as the name, the step it is at while it is made', () => {
    const chain = chainSchema.parse(answer)
    expect(chainCodeLineOf(chain)).toBe('SEED-SO-0105 · SEED-C4')
    expect(chainCodeLineOf({ ...chain, order: null })).toBe('L1')
    expect(chainCodeLineOf({ ...chain, order: { ...chain.order!, customerCode: null } })).toBe('SEED-SO-0105')
    expect(chainNameOf(chain)).toBe('Team wear — hoodies and T-shirts')
    expect(chainNameOf({ ...chain, order: { ...chain.order!, subject: '  ' } })).toBe('Line 1 (A1)')
    expect(chainPlaceOf(chain, chainFacts(chain).pieces)?.operationId).toBe('op-print')
    expect(chainPlaceOf(chain, 0)).toBeNull()
    expect(chainFacts(chain)).toMatchObject({ pieces: 36, bundle: 12 })
    // A lot with no bundle yet (null) parses and says no "bundles of".
    expect(chainFacts(chainSchema.parse({ ...answer, lots: [{ ...answer.lots[0]!, bundleSize: null }] })).bundle).toBeNull()
  })

  it('draws the order\'s head, the life chip in the step\'s colour, "bundles of 12" and "done / pieces" cells; never a customer name', () => {
    const html = view()
    const head = ['SEED-SO-0105 · SEED-C4', 'Team wear — hoodies and T-shirts · 36 pieces', 'Print the logo', 'bundles of 12'].map((word) => html.indexOf(word))
    expect(head.every((at) => at > 0)).toBe(true)
    expect([...head].sort((a, b) => a - b)).toEqual(head)
    expect(html).toMatch(/fw-chains-hero fw-dept-tone-pink/)
    expect(html).toMatch(/\/ (<!-- -->)?24/)
    expect(html).toContain('24 pieces')
  })

  // owr-s5-17 (look row W-8 (1)): an order still Confirmed while its work stands on the chain is made on it too (the step it is at);
  // an order past the chain (Ready to ship) says its life word.
  it('Confirmed on the chain wears the step too; an order past it shows its life word; an older answer the line as before', () => {
    const confirmed = view(chainSchema.parse({ ...answer, order: { ...answer.order, life: 'CONFIRMED' } }))
    expect(confirmed).toMatch(/fw-chains-hero fw-dept-tone-pink/)
    expect(confirmed).not.toContain('data-life="CONFIRMED"')
    expect(view(chainSchema.parse({ ...answer, order: { ...answer.order, life: 'READY_TO_SHIP' } }))).toContain('data-life="READY_TO_SHIP"')
    const older = view(chainSchema.parse({ line: answer.line, steps: answer.steps, lots: answer.lots.map((lot) => ({ workOrderSizeId: lot.workOrderSizeId, model: lot.model, size: lot.size, perStep: lot.perStep })) }))
    expect(older).toContain('Line 1 (A1)')
    expect(older).not.toMatch(/fw-chains-hero fw-dept-tone/)
    expect(older).not.toContain('bundles of')
  })
})

// owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 30; P/lines.js chainHead `door === 'office'`): the office head says the customer's NAME
// ("SEED-SO-0105 · Northline Track Days") when the read names it (office only, a customer the reader reaches); else its code.
describe('the office chain\'s head says the customer\'s name (look row 30)', () => {
  const answer = {
    line: { id: 'line-1', code: 'L1', name: 'Line 1 (A1)' },
    order: { salesOrderId: 'order-105', number: 'SEED-SO-0105', customerCode: 'SEED-C4', customerName: 'Northline Track Days Example', subject: 'Team wear — hoodies and T-shirts', life: 'CONFIRMED' },
    steps: [],
    lots: [],
  }

  it('"number · customer NAME"; its code when the name is null, blank or absent (an older answer, or a customer out of reach)', () => {
    const chain = chainSchema.parse(answer)
    expect(chain.order?.customerName).toBe('Northline Track Days Example')
    expect(chainCodeLineOf(chain)).toBe('SEED-SO-0105 · Northline Track Days Example')
    for (const customerName of [null, '  ', undefined]) expect(chainCodeLineOf({ ...chain, order: { ...chain.order!, customerName } })).toBe('SEED-SO-0105 · SEED-C4')
    expect(chainCodeLineOf(chainSchema.parse({ ...answer, order: { ...answer.order, customerName: undefined } }))).toBe('SEED-SO-0105 · SEED-C4')
  })

  it('draws the name on the head card, never the code beside it', () => {
    const html = drawOffice(
      createElement(ChainsView, { model: { lines: [answer.line], lineId: 'line-1', chain: chainSchema.parse(answer), state: 'ready', problem: null }, onLine: () => undefined, onRetry: () => undefined }),
      ['production-chains'],
    )
    expect(html).toContain('SEED-SO-0105 · Northline Track Days Example')
    expect(html).not.toContain('SEED-C4')
  })
})
