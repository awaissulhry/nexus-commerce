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
import { boardOf, holdChipsOf, lanesOf, NOT_STARTED, pickedLane, unplacedOf, urgentChipOf } from './model'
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

  it('the design cases in both languages: no raw key, nothing of another brand, no key the wall forbids', () => {
    const cases = everyCase(designScreen).filter(([, id]) => id === 'board' || id === 'board-status')
    expect(cases).toHaveLength(4)
    for (const [locale, id, html] of cases) {
      expect(leftKeys(html, ['board', 'list', 'cell']), `${locale} ${id}`).toEqual([])
      expect(scanText(textOf(html), BRAND_ALPHA), `${locale} ${id}`).toEqual([])
      expect(html, `${locale} ${id}`).toContain('fw-pboard-lane')
    }
    expect(textOf(cases.find(([locale, id]) => locale === 'en' && id === 'board-status')![2])).toContain('each order is in one of the five stages')
    expect(forbiddenKeysIn(board())).toEqual([])
  })
})
