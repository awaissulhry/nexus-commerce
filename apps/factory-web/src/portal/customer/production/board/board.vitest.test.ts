import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { forbiddenKeysIn } from '@nexus/factory-domain/production-brand/portal-read'
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import type { Locale } from '../../../../lib/i18n/locales'
import { everyCase, leftKeys, render, textOf } from '../../../../lib/record-thread/parts/testing'
import { scanText } from '../../../../lib/testing/brand-scan'
import { BRAND_ALPHA } from '../../../../lib/testing/two-brands'
import { productionBoardSchema, type ProductionBoard, type ProductionRow } from '../api'
import { designScreen } from '../fixtures'
import { NS } from '../model'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { tabHolds } from '../../orders/sheet/adapter'
import { boardOf, holdChipsOf, lanesOf, NOT_STARTED, pickedLane, SENT, unplacedOf, urgentChipOf } from './model'
import { wholeBoard, type CountedOrder } from './whole'
import { ProductionBoardView } from './view/ProductionBoardView'

/** N20 — the customer's My production as a board (made-up names and numbers). */
const t = (locale: Locale) => createTranslator(locale, CATALOGUE[locale][NS] ?? {})
const w = (en: string, it = en) => ({ en, it })
const STAGE = { PREPARING: w('Preparing'), CUTTING: w('Cutting'), SEWING: w('Sewing'), QUALITY: w('Quality check'), READY: w('Ready to ship', 'Pronto per la spedizione') }

const row = (n: number, over: Partial<ProductionRow> = {}): ProductionRow => ({
  id: `o${n}`,
  customerRef: `PO-7${n}`,
  number: null,
  yourNumber: customerNumberOf('ORDER', n),
  orderedOn: '2026-12-01',
  styles: [{ code: 'JKT-01', name: 'Coach jacket' }],
  pieces: 12,
  promiseDate: null,
  originalPromiseDate: null,
  promiseMoved: false,
  stage: { code: 'SEWING', words: STAGE.SEWING, since: null, next: null },
  health: { code: 'LATE', words: w('Late', 'In ritardo'), reason: null },
  waiting: { code: 'US', words: w('Waiting on us'), since: null },
  marks: { onHold: false, paused: false, partlyShipped: false, changePending: false, words: [] },
  urgency: { code: 'REGULAR', words: w('Regular'), urgentRank: null, asked: false, askedWords: null, byUs: false, byUsWords: null, locked: false, lockWords: null },
  next: null,
  count: null,
  ...over,
})
const look = (en: string, it: string, tone: string, icon: string) => ({ name: w(en, it), shortName: w(en, it), tone, icon })
const board = (over: Partial<ProductionBoard> = {}): ProductionBoard => ({
  asOf: '2026-12-17T09:42:00.000Z',
  level: 'PROGRESS',
  levelWords: w('+ Progress'),
  urgencyOn: true,
  urgentUse: null,
  chip: 'ALL',
  chips: [],
  count: 3,
  items: [
    row(1, { urgency: { ...row(1).urgency!, code: 'URGENT', words: w('Urgent', 'Urgente'), urgentRank: 1 } }),
    row(2, { marks: { ...row(2).marks, onHold: true, partlyShipped: true, words: [w('On hold', 'In sospeso'), w('Partly shipped')] } }),
    row(3, { stage: { code: 'PREPARING', words: STAGE.PREPARING, since: null, next: null }, health: null }),
  ],
  lanes: [
    { key: 'd1', stage: null, department: look('Patchwork & printing', 'Patchwork e stampa', 'pink', 'layers'), cards: [{ orderId: 'o1', pieces: 5 }, { orderId: 'o2', pieces: 12 }] },
    { key: 'd2', stage: null, department: look('Hand work', 'Lavoro a mano', 'lime', 'hand'), cards: [{ orderId: 'o1', pieces: 7 }] },
  ],
  unplaced: ['o3'],
  more: false,
  live: { events: [] },
  sendable: [],
  ...over,
})
const tb = (locale: Locale) => createTranslator(locale, CATALOGUE[locale]['portal-order-acts'] ?? {})
const lanes = (read: ProductionBoard, locale: Locale = 'en') => lanesOf(read, locale, t(locale), tb(locale))
const draw = (read: ProductionBoard | null, locale: Locale = 'en', more: { updates?: number; packagesHref?: string; subjectOf?: (row: ProductionRow) => string | null } = {}) =>
  render(createElement(ProductionBoardView, { model: { board: read, prefix: '/p/X', updates: more.updates ?? 0, pictures: null, packagesHref: more.packagesHref ?? null, ...(more.subjectOf ? { subjectOf: more.subjectOf } : {}) } }), locale)

describe('the lanes of an answer', () => {
  it('"Not started" first; a department by its ONE short name in the page’s language, its orders and pieces counted from its own cards', () => {
    const [none, patch, hand] = lanes(board())
    expect([none!.key, none!.name, none!.short, none!.cards.map((card) => [card.row.id, card.pieces])]).toEqual([NOT_STARTED, 'Not started', '1', [['o3', `${board().items[2]!.pieces} pieces`]]])
    expect([patch!.name, patch!.hint, patch!.tone, patch!.short, patch!.count]).toEqual(['Patch & print', 'Patchwork & printing', 'pink', '2', '2 orders · 17 pcs'])
    expect([hand!.name, hand!.hint, hand!.count]).toEqual(['Hand work', null, '1 order · 7 pcs'])
    expect(patch!.cards.map((card) => [card.pieces, card.said])).toEqual([['5 of 12', '5 of 12 pieces are here'], ['12 of 12', '12 of 12 pieces are here']])
    expect(lanes(board(), 'it').map((lane) => lane.name)).toEqual(['Da iniziare', 'Patch e stampa', 'Lavoro a mano'])
  })

  it('what is ready to send counts its pieces, not its orders', () => {
    const ready = lanes(board({ lanes: [{ key: 'READY', stage: { code: 'READY', words: STAGE.READY }, department: null, cards: [{ orderId: 'o1', pieces: 3 }, { orderId: 'o2', pieces: 4 }] }] })).at(-1)!
    expect([ready.name, ready.short]).toEqual(['Ready to send', '7 pieces'])
  })

  it('at Status the five stages stand alone, and a card says all its pieces', () => {
    const plain = lanes(board({ level: 'STATUS', lanes: [{ key: 'SEWING', stage: { code: 'SEWING', words: STAGE.SEWING }, department: null, cards: [{ orderId: 'o1', pieces: null }] }, { key: 'READY', stage: { code: 'READY', words: STAGE.READY }, department: null, cards: [] }] }))
    expect(plain.map((lane) => [lane.name, lane.tone, lane.count])).toEqual([['Sewing', 'slate', '1 order · 12 pcs'], ['Ready to send', 'emerald', '0 orders · 0 pcs']])
    expect(plain[0]!.cards[0]!.pieces).toBe('12 pieces')
  })

  it('a card of an order that is not in the answer is not drawn', () => {
    expect(lanes(board({ items: [row(2)] }))[1]!.cards.map((card) => card.row.id)).toEqual(['o2'])
  })

  it('a phone shows the picked lane while it is there, else the first with an order the factory started', () => {
    const some = lanes(board({ lanes: [{ ...board().lanes[0]!, cards: [] }, board().lanes[1]!] }))
    expect(pickedLane(some, 'd1')!.key).toBe('d1')
    expect(pickedLane(some, null)!.key).toBe('d2')
    expect(pickedLane(some, 'gone')!.key).toBe('d2')
    expect(pickedLane(lanes(board({ lanes: [] })), null)!.key).toBe(NOT_STARTED)
    expect(pickedLane([], null)).toBeNull()
  })

  it('the orders in no lane: not started, or in work with no department to show', () => {
    const { notStarted, elsewhere } = unplacedOf(board({ unplaced: ['o2', 'o3'] }))
    expect([notStarted.map((one) => one.id), elsewhere.map((one) => one.id)]).toEqual([['o3'], ['o2']])
  })

  it('Urgent n while urgency is on; a hold in the API’s words, never another mark', () => {
    const [urgent, held] = board().items
    expect([urgentChipOf(urgent!, true, 'en'), urgentChipOf(urgent!, false, 'en'), urgentChipOf(held!, true, 'en')]).toEqual(['Urgent 1', null, null])
    expect([holdChipsOf(held!, 'en'), holdChipsOf(urgent!, 'en')]).toEqual([['On hold'], []])
  })

  it('the list’s answer is no board; a field the API adds never breaks the page', () => {
    const { lanes: _lanes, unplaced: _unplaced, more: _more, ...list } = board()
    expect(boardOf(list)).toBeNull()
    expect(boardOf(board())).not.toBeNull()
    expect(productionBoardSchema.parse({ ...board(), later: 1 }).lanes).toHaveLength(2)
  })
})

describe('the board drawn', () => {
  it('a card for each order and lane, each a door to its order, with its number, its subject and its pieces', () => {
    const html = draw(board(), 'en', { subjectOf: (one) => (one.id === 'o1' ? 'Seed race suits' : null) })
    expect(html.match(/class="fw-pboard-card"/g)).toHaveLength(4)
    expect(html.match(/href="\/p\/X\/orders\/o1\?tab=overview"/g)).toHaveLength(2)
    const text = textOf(html)
    for (const words of ['Not started', 'Patch & print', 'Seed race suits', '5 of 12', 'Late', 'Urgent 1', 'On hold']) expect(text, words).toContain(words)
    expect(html).toContain('aria-label="5 of 12 pieces are here"')
    expect(text).not.toContain('The factory shares the status')
  })

  it('orders in work and every column empty: the board says why; not once a piece stands somewhere, nor for no order at all', () => {
    const says = 'The work on your pieces has not begun yet.'
    const waiting = board({ items: board().items.slice(2), lanes: board().lanes.map((lane) => ({ ...lane, cards: [] })), unplaced: ['o3'] })
    expect(textOf(draw(waiting))).toContain(says)
    expect(textOf(draw(waiting, 'it'))).toContain('non è ancora iniziato')
    expect(textOf(draw(board()))).not.toContain(says)
    expect(textOf(draw({ ...waiting, items: [], unplaced: [] }))).not.toContain(says)
    // Begun, with no column to show it in: its own line says that.
    expect(textOf(draw({ ...waiting, items: board().items.slice(0, 1), unplaced: ['o1'] }))).not.toContain(says)
    // The five plain stages have a column for what is not started.
    expect(textOf(draw({ ...waiting, level: 'STATUS' }))).not.toContain(says)
  })

  it('what is ready goes on to the packages, where they are switched on', () => {
    const ready = board({ lanes: [{ key: 'READY', stage: { code: 'READY', words: STAGE.READY }, department: null, cards: [{ orderId: 'o1', pieces: 3 }] }] })
    expect(draw(ready, 'en', { packagesHref: '/p/X/packages' })).toMatch(/href="\/p\/X\/packages"[^>]*>.*Send a package/)
    expect(draw(ready)).not.toContain('Send a package')
  })

  it('being read, changed since, with more than it holds: each said in words', () => {
    expect(draw(null)).toContain('aria-label="Reading where your pieces are…"')
    const text = textOf(draw(board({ more: true }), 'en', { updates: 2 }))
    for (const words of ['2 updates · Show', 'Some pieces of very large orders are not shown here.']) expect(text, words).toContain(words)
  })

  it('the board is there before the orders are: the lane of what was sent has its place, first, and says no number yet', () => {
    const kept = lanesOf(board(), 'en', t('en'), tb('en'), undefined, true)
    expect(kept.map((lane) => [lane.key, lane.coming ?? false])).toEqual([[SENT, true], [NOT_STARTED, false], ['d1', false], ['d2', false]])
    expect([kept[0]!.short, kept[0]!.count, kept[0]!.cards]).toEqual(['', '', []])
    // A phone opens on the first lane with an order in it, never on the one that is kept.
    expect(pickedLane(kept, null)!.key).toBe('d1')
    // The orders are read: what was sent stands in it, as many lanes as before; nothing sent, no lane.
    const whole = wholeBoard(board(), [{ id: 'sent', life: 'SENT', name: 'Your order 9', pieces: 4, day: null, href: null, picture: null }], false)
    expect(lanesOf(whole.board, 'en', t('en'), tb('en'), whole.sent, true).map((lane) => [lane.key, lane.coming ?? false])).toEqual([[SENT, false], [NOT_STARTED, false], ['d1', false], ['d2', false]])
    expect(lanesOf(board(), 'en', t('en'), tb('en'), new Set()).map((lane) => lane.key)).not.toContain(SENT)
    // Only where the last board of this browser had it, and only while the page reads its orders.
    const hook = readFileSync(new URL('./use-sent-lane.ts', import.meta.url), 'utf8')
    expect(hook).toContain('return reading && had')
    expect(hook).toContain('const has = reading || !sent ? null : sent.size > 0')
  })

  it('the design cases in both languages: no raw key, nothing of another brand, no key the wall forbids', () => {
    const cases = everyCase(designScreen).filter(([, id]) => id === 'board' || id === 'board-status')
    expect(cases).toHaveLength(4)
    for (const [locale, id, html] of cases) {
      expect(leftKeys(html, ['board', 'list', 'cell']), `${locale} ${id}`).toEqual([])
      expect(scanText(textOf(html), BRAND_ALPHA), `${locale} ${id}`).toEqual([])
      expect(html, `${locale} ${id}`).toContain('fw-pboard-lane')
    }
    expect(textOf(cases.find(([locale, id]) => locale === 'en' && id === 'board-status')![2])).toContain('each order stands whole in one column')
    expect(forbiddenKeysIn(board())).toEqual([])
  })
})

describe('the board and the tab "In work" say one number', () => {
  const counted = (id: string, life: OrderLife, more: Partial<CountedOrder> = {}): CountedOrder => ({ id, life, name: `Your order ${id}`, pieces: 4, day: '2026-12-22', href: `/p/X/orders/requests/${id}`, picture: null, ...more })
  /** Every order a customer can have, by the state it is in. Of these the factory's answer holds only what it confirmed and follows. */
  const STATES: readonly (readonly [string, CountedOrder, 'answer' | null])[] = [
    ['a draft', counted('draft', 'DRAFT'), null],
    ['a request written like an e-mail', counted('inquiry:1', 'SENT'), null],
    ['sent, not confirmed', counted('sent', 'SENT'), null],
    ['confirmed, waits for a yes', counted('o3', 'CONFIRMED'), 'answer'],
    ['confirmed, not followed yet', counted('new', 'CONFIRMED'), null],
    ['in work', counted('o1', 'IN_PRODUCTION'), 'answer'],
    ['packed', counted('o2', 'READY_TO_SHIP'), 'answer'],
    ['on its way', counted('way', 'SHIPPED'), 'answer'],
    ['at our warehouse', counted('stop', 'AT_OUR_WAREHOUSE'), null],
    ['here', counted('here', 'DELIVERED'), null],
    ['withdrawn', counted('gone', 'WITHDRAWN'), null],
  ]
  const answer = board({ items: [...board().items, { ...row(1), id: 'way' }], unplaced: ['o3', 'way'] })
  const drawn = (orders: readonly CountedOrder[], read = answer) => {
    const whole = wholeBoard(read, orders)
    const at = lanesOf(whole.board, 'en', t('en'), tb('en'), whole.sent)
    const unplaced = unplacedOf(whole.board, whole.sent)
    return { whole, at, ids: new Set([...at.flatMap((lane) => lane.cards.map((card) => card.row.id)), ...unplaced.elsewhere.map((one) => one.id)]) }
  }

  it('all states together: every order the tab counts stands on the board, and no other', () => {
    const orders = STATES.map(([, order]) => order)
    const tab = orders.filter((order) => tabHolds('OPEN', order.life)).map((order) => order.id)
    expect([...drawn(orders).ids].sort()).toEqual([...tab].sort())
  })

  it('each state alone: counted and drawn, or neither', () => {
    for (const [name, order, from] of STATES) {
      const read = board({ items: from ? answer.items.filter((one) => one.id === order.id) : [], lanes: [], unplaced: from ? [order.id] : [] })
      expect(drawn([order], read).ids.size, name).toBe(tabHolds('OPEN', order.life) ? 1 : 0)
    }
  })

  it('the first day: what was sent stands in the first lane, with the day it was sent; with nothing sent there is no such lane', () => {
    const none = board({ items: [], lanes: [], unplaced: [] })
    const { at, whole } = drawn([counted('sent', 'SENT', { name: 'Your order 1' }), counted('inquiry:1', 'SENT', { name: 'Your request 2' })], none)
    expect([at[0]!.key, at[0]!.name, at[0]!.short, at[0]!.cards.map((card) => card.row.id)]).toEqual([SENT, 'Sent, we read it', '2', ['sent', 'inquiry:1']])
    expect(pickedLane(at, null)!.key).toBe(SENT)
    const html = render(createElement(ProductionBoardView, { model: { board: whole.board, sent: whole.sent, others: whole.others, prefix: '/p/X', updates: 0, pictures: null } }), 'en')
    for (const words of ['Sent, we read it', 'Your order 1', 'Your request 2', 'Sent 22']) expect(textOf(html), words).toContain(words)
    expect(html).toContain('href="/p/X/orders/requests/sent"')
    expect(drawn([counted('o1', 'IN_PRODUCTION')]).at.map((lane) => lane.key)).not.toContain(SENT)
    expect(tb('it')('board.sent')).toBe('Inviati, li leggiamo')
  })

  it('answered with a quote: its card says so, and whose turn it is, in place of the day it was sent', () => {
    const none = board({ items: [], lanes: [], unplaced: [] })
    const said = (quote: CountedOrder['quote'], locale: 'en' | 'it' = 'en') => {
      const { whole } = drawn([counted('sent', 'SENT', { name: 'Your order 1', quote })], none)
      return textOf(render(createElement(ProductionBoardView, { model: { board: whole.board, sent: whole.sent, others: whole.others, prefix: '/p/X', updates: 0, pictures: null } }), locale))
    }
    expect(said('ASKS')).toContain('Your yes or no to the quote')
    expect(said('ASKS', 'it')).toContain('Il vostro sì o no all’offerta')
    expect(said('STANDS')).toContain('The factory answers with a quote')
    for (const quote of ['ASKS', 'STANDS'] as const) expect(said(quote)).not.toContain('Sent 22')
    expect(said(null)).toContain('Sent 22')
  })

  it('a very long list that is not read to its end: an order the page does not know stays as the factory says it', () => {
    expect(wholeBoard(answer, [], false).board.items).toHaveLength(answer.items.length)
    expect(wholeBoard(answer, []).board.items).toHaveLength(0)
  })
})
