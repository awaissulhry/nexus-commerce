import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isTransactional, PARTNER_EMAIL_TOPICS, TOPIC_WORDS } from '@nexus/factory-domain/portal/notifications/topics'
import { partnerSentence } from '@nexus/factory-domain/portal/notifications/messages'
import type { ApiClient } from '../../../lib/api/client'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA, type BrandFixture } from '../../../lib/testing/two-brands'
import { backOnFrequency, emailTopicNoteKey, taskGroupsOf } from '../../shell/model'
import { fetchHomeOrders, fetchOrdersWait, homeOrdersSchema, type ApprovalRead, type HomeOrder, type HomeOrdersRead } from './api'
import { greetingKeyOf, homeBandOf, hourIn } from './band'
import { designScreen } from './fixtures'
import { CustomerHomeView } from './view/CustomerHomeView'
import { rowNameOf } from '../orders/sheet/model'
import {
  answerProblem,
  answerRefusal,
  approvalIds,
  isFirstDay,
  approvalOfTask,
  approvalTitle,
  commentNeeded,
  decisionsOf,
  homeWaitsOf,
  lifeOfRow,
  orderCountsOf,
  orderWaitsOf,
  referenceOf,
  requestHeld,
  taskWaitsOf,
  taskWordsOf,
  tilesOf,
  waitingCountOf,
  workCardsOf,
  newestOf, workOf,
} from './model'
import type { Ask } from '../answers/model'
import { tabHolds } from '../orders/sheet/adapter'

/**
 * SCR-183 › the customer's Home: what waits first (what needs a yes, prices, deposits, what the orders still need, the frame's task list in
 * the same rows), the three tiles (counted by the orders' life from ONE read, and where each opens), the cards of the orders in work, the band "Good morning, <first name>", the rules of the
 * Approve pop-up, every design case in Italian and English (no raw key, no office series, no price, no worker), and the brand wall:
 * customer B's Home never moves with customer A's orders and names nothing of A.
 */

const UUID = (n: number) => `0190f0e2-1830-7000-8000-${String(n).padStart(12, '0')}`
const PREFIX = '/p/BRAND-ALPHA'

const row = (n: number, over: Partial<HomeOrder> = {}): HomeOrder => ({
  kind: 'ORDER',
  id: UUID(200 + n),
  customerRef: `PO-${n}`,
  subject: null,
  yourNumber: { seq: n, words: { en: `Your order ${n}`, it: `Il vostro ordine ${n}` } },
  status: 'CONFIRMED',
  page: { kind: 'order', id: UUID(200 + n) },
  life: 'CONFIRMED',
  lines: [],
  waits: [],
  ...over,
})
const readOf = (items: HomeOrder[], over: Partial<HomeOrdersRead> = {}): HomeOrdersRead => ({ asOf: '2026-11-28T09:00:00.000Z', chips: [], count: items.filter((item) => item.kind !== 'DRAFT').length, items, live: { events: [] }, ...over })

describe('the three tiles', () => {
  it('In work = sent + confirmed + in production + ready, as the tab of Orders counts it: a draft still lies with the customer; Shipped = on the way or at the factory’s warehouse; Delivered', () => {
    const read = readOf([
      row(1, { kind: 'DRAFT', life: 'DRAFT', status: null }),
      row(2, { kind: 'REQUEST', life: 'SENT', status: 'REQUESTED' }),
      row(3),
      row(4, { life: 'IN_PRODUCTION', status: 'IN_PRODUCTION' }),
      row(5, { life: 'READY_TO_SHIP', status: 'READY' }),
      row(6, { life: 'SHIPPED', status: 'PARTLY_SHIPPED' }),
      row(7, { life: 'AT_OUR_WAREHOUSE', status: 'SHIPPED' }),
      row(8, { life: 'DELIVERED', status: 'DELIVERED' }),
      row(9, { life: 'WITHDRAWN', status: 'CANCELLED' }),
    ])
    expect(orderCountsOf(read)).toEqual({ work: 4, shipped: 2, delivered: 1 })
    // One meaning, two pages: each tile counts what its tab of Orders holds.
    const held = (tab: 'OPEN' | 'SHIPPED' | 'DELIVERED') => read.items.filter((entry) => tabHolds(tab, lifeOfRow(entry)!)).length
    expect([held('OPEN'), held('SHIPPED'), held('DELIVERED')]).toEqual([4, 2, 1])
    expect(orderCountsOf(null)).toEqual({ work: null, shipped: null, delivered: null })
  })

  it('an older answer without the life word: from its kind, else its customer status', () => {
    expect(lifeOfRow({ kind: 'DRAFT', status: null })).toBe('DRAFT')
    expect(lifeOfRow({ kind: 'REQUEST', status: 'REQUESTED' })).toBe('SENT')
    expect(lifeOfRow({ kind: 'ORDER', status: 'IN_PRODUCTION' })).toBe('IN_PRODUCTION')
    expect(lifeOfRow({ kind: 'ORDER', status: 'READY' })).toBe('READY_TO_SHIP')
    expect(lifeOfRow({ kind: 'ORDER', status: null })).toBeNull()
  })

  it('more orders than one read holds: the server’s chips count them, never with the drafts of the read; a missing chip is a dash', () => {
    const read = readOf([row(1, { kind: 'DRAFT', life: 'DRAFT', status: null }), row(2)], {
      count: 250,
      chips: [
        { chip: 'REQUESTED', count: 3 },
        { chip: 'CONFIRMED', count: 20 },
        { chip: 'IN_PRODUCTION', count: 40 },
        { chip: 'READY', count: 2 },
        { chip: 'SHIPPED', count: 9 },
        { chip: 'DELIVERED', count: 170 },
      ],
    })
    expect(orderCountsOf(read)).toEqual({ work: 65, shipped: 9, delivered: 170 })
    expect(orderCountsOf({ ...read, chips: read.chips.filter((chip) => chip.chip !== 'READY') }).work).toBeNull()
  })

  it('in the prototype’s order and colours; each opens Orders on its tab; no Orders page, no link', () => {
    const tiles = tilesOf({ counts: { work: 3, shipped: 0, delivered: 1 }, ordersHref: `${PREFIX}/orders` })
    expect(tiles.map((tile) => [tile.id, tile.tone, tile.value, tile.href])).toEqual([
      ['work', 'orange', 3, `${PREFIX}/orders?chip=OPEN`],
      ['shipped', 'blue', 0, `${PREFIX}/orders?chip=SHIPPED`],
      ['delivered', 'emerald', 1, `${PREFIX}/orders?chip=DELIVERED`],
    ])
    expect(tilesOf({ counts: { work: null, shipped: null, delivered: null }, ordersHref: null }).every((tile) => tile.href === null && tile.value === null)).toBe(true)
  })
})

describe('Your orders in work', () => {
  // owr-s2-31 (look S2-23b, moved on purpose: Home said "Your order" where the Sheet and the List said "Your order 12", and "Your order"
  // where they said "Draft"): ONE rule — the customer's own number (an order's, a sent order's), a draft "Draft", else "Your order".
  it('one card per order in work, named as the Sheet and the List name the row: "Your order 14", a sent "Your order 30", a draft "Draft"', () => {
    const read = readOf([
      row(14, { subject: 'Race suits 2027' }),
      row(13, { life: 'IN_PRODUCTION', status: 'IN_PRODUCTION', waits: [{ kind: 'LATE', count: null }] }),
      row(30, { kind: 'REQUEST', life: 'SENT', status: 'REQUESTED', subject: 'Club vests', page: { kind: 'request', id: UUID(330) } }),
      row(32, { kind: 'REQUEST', life: 'SENT', status: 'REQUESTED', subject: 'Rain covers', yourNumber: null, page: { kind: 'request', id: UUID(332) } }),
      row(31, { kind: 'DRAFT', life: 'DRAFT', status: null, customerRef: null, subject: null, yourNumber: null, page: undefined }),
      row(6, { life: 'DELIVERED', status: 'DELIVERED' }),
      row(7, { life: 'SHIPPED', status: 'SHIPPED' }),
    ])
    const cards = workCardsOf(read, PREFIX, 'en')
    expect(cards.map((card) => [card.number, card.draft, card.subject, card.life, card.late, card.href, card.picture.source])).toEqual([
      ['Your order 14', false, 'Race suits 2027', 'CONFIRMED', false, `${PREFIX}/orders/${UUID(214)}`, 'customerOrder'],
      ['Your order 13', false, 'PO-13', 'IN_PRODUCTION', true, `${PREFIX}/orders/${UUID(213)}`, 'customerOrder'],
      ['Your order 30', false, 'Club vests', 'SENT', false, `${PREFIX}/orders/requests/${UUID(330)}`, 'customerRequest'],
      [null, false, 'Rain covers', 'SENT', false, `${PREFIX}/orders/requests/${UUID(332)}`, 'customerRequest'],
      [null, true, null, 'DRAFT', false, `${PREFIX}/orders/requests/${UUID(231)}`, 'customerRequest'],
    ])
    expect(workCardsOf(read, PREFIX, 'it')[0]!.number).toBe('Il vostro ordine 14')
    expect(workCardsOf(read, PREFIX, 'it')[2]!.number).toBe('Il vostro ordine 30')
    // The Sheet's own rule, the same rows: the number, "Your order" before one existed, a draft none (the part says "Draft").
    expect(read.items.map((item) => rowNameOf(item, 'en'))).toEqual([
      { kind: 'NUMBER', words: 'Your order 14' },
      { kind: 'NUMBER', words: 'Your order 13' },
      { kind: 'NUMBER', words: 'Your order 30' },
      { kind: 'YOUR_ORDER' },
      { kind: 'DRAFT' },
      { kind: 'NUMBER', words: 'Your order 6' },
      { kind: 'NUMBER', words: 'Your order 7' },
    ])
    // Both pages read the rule from ONE place (the Sheet's model), and the subject too.
    const model = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    expect(model).toContain("import { rowNameOf, rowTitleOf } from '../orders/sheet/model'")
    const adapter = readFileSync(new URL('../orders/sheet/adapter.ts', import.meta.url), 'utf8')
    expect(adapter).toContain('const name = rowNameOf(order, ctx.locale)')
  })

  // owb-po-lm1b: the server's department bar of an ORDER row (numbers and states only).
  it('the department bar of an order as the server says it; none for an empty or absent bar, nor for a draft or a sent order', () => {
    const steps = [
      { no: 1, state: 'DONE' as const },
      { no: 2, state: 'NOW' as const },
      { no: 4, state: 'TO_COME' as const },
    ]
    const read = readOf([
      row(13, { life: 'IN_PRODUCTION', status: 'IN_PRODUCTION', departments: steps }),
      row(14, { departments: [] }),
      row(15, { departments: null }),
      row(16),
      row(30, { kind: 'REQUEST', life: 'SENT', status: 'REQUESTED', departments: steps }),
    ])
    expect(workCardsOf(read, PREFIX, 'en').map((card) => card.departments)).toEqual([steps, null, null, null, null])
    // Without departments the card has the board's own word for the stage.
    const staged = readOf([row(14, { life: 'IN_PRODUCTION', status: 'IN_PRODUCTION', stage: { it: 'Taglio', en: 'Cutting' } }), row(15, {})])
    expect([workCardsOf(staged, PREFIX, 'en').map((card) => card.stage), workCardsOf(staged, PREFIX, 'it').map((card) => card.stage)]).toEqual([['Cutting', null], ['Taglio', null]])
    // An unknown state is no bar (never a failed read).
    const parsed = homeOrdersSchema.parse({ ...read, items: [{ ...row(17), departments: [{ no: 1, state: 'SOMEWHERE' }] }] })
    expect(parsed.items[0]!.departments).toBeUndefined()
  })
})

// owb-po-lm1d: the server's department bar reaches the card whole (the web drops nothing): a raw sheet answer as the API writes it.
describe('the department bar from the API’s answer', () => {
  it('an ORDER row’s departments survive Home’s schema and become the card’s bar and its department chip', async () => {
    const raw = {
      asOf: '2026-11-28T18:00:00.000Z',
      seesPrices: false,
      chip: 'ALL',
      chips: [{ chip: 'ALL', count: 1, words: { it: 'Tutti', en: 'All' } }],
      count: 1,
      items: [
        {
          kind: 'ORDER', id: UUID(205), customerRef: 'SEED-PO-W39-2', subject: null, number: null, yourNumber: { seq: 5, words: { en: 'Your order 5', it: 'Il vostro ordine 5' } },
          orderedOn: '2026-09-20', status: 'IN_PRODUCTION', words: { it: 'In produzione', en: 'In production' }, promiseDate: null, originalPromiseDate: null, promiseMoved: false, movedLately: false,
          requestedDate: null, pieces: { ordered: 5, shipped: 0, open: 5 }, currency: 'EUR', nextShipment: null, progressPercent: null, values: {}, needsYou: false,
          page: { kind: 'order', id: UUID(205) }, life: 'IN_PRODUCTION', lifeNote: null, lines: [], ownColumnIds: [], waits: [], may: { edit: false, send: false, delete: false, takeBack: false, picture: true }, version: 3,
          departments: [{ no: 1, state: 'DONE' }, { no: 2, state: 'NOW' }, { no: 4, state: 'TO_COME' }],
        },
      ],
      live: { events: [] },
      groups: [], open: 1, needsYou: 0, ownColumns: [],
    }
    const api = { get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse(raw) } as unknown as ApiClient
    const cards = workCardsOf(await fetchHomeOrders(api, { drafts: false }), PREFIX, 'en')
    expect(cards.map((card) => [card.number, card.life, card.departments])).toEqual([['Your order 5', 'IN_PRODUCTION', [{ no: 1, state: 'DONE' }, { no: 2, state: 'NOW' }, { no: 4, state: 'TO_COME' }]]])
    // null from the API (no basket and no line route with departments, or waiting for our yes): no bar, the chip "In production".
    const none = workCardsOf(await fetchHomeOrders({ get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse({ ...raw, items: [{ ...raw.items[0], departments: null }] }) } as unknown as ApiClient, { drafts: false }), PREFIX, 'en')
    expect(none[0]!.departments).toBeNull()
  })
})

describe('Waiting for you', () => {
  const line = (seq: number, over: Partial<NonNullable<HomeOrder['lines']>[number]> = {}) => ({ id: UUID(900 + seq), seq, model: { kind: 'NEW', words: 'Race suit' }, material: 'Leather', sizes: '50 × 2', ...over })

  it('one row for each order: its lines without a leather, else without sizes; never of a draft, a made, a shipped, a delivered or a withdrawn order', () => {
    const open = [line(1, { material: null })]
    const read = readOf([
      row(14, { subject: 'Race suits 2027', lines: [line(1), line(2, { material: null, sizes: null }), line(3, { material: null }), line(4, { model: { kind: 'TEXT', words: 'As in the message' }, material: null })] }),
      row(15, { lines: [line(3, { sizes: null })] }),
      row(8, { life: 'AT_OUR_WAREHOUSE', status: 'SHIPPED', lines: open, waits: [{ kind: 'SEND_LABEL', count: null }] }),
      row(5, { life: 'READY_TO_SHIP', status: 'READY', lines: open }),
      row(7, { life: 'SHIPPED', status: 'SHIPPED', lines: open }),
      row(31, { kind: 'DRAFT', life: 'DRAFT', status: null, lines: open }),
      row(6, { life: 'DELIVERED', status: 'DELIVERED', lines: open }),
      row(9, { life: 'WITHDRAWN', status: 'CANCELLED', lines: open }),
    ])
    const rows = orderWaitsOf(read, PREFIX, 'en')
    expect(rows.map((entry) => (entry.kind === 'detail' ? [entry.number, entry.open, entry.lines, entry.what, entry.href] : [entry.kind, 'number' in entry ? entry.number : null]))).toEqual([
      ['Your order 14', 'leather', 2, null, `${PREFIX}/orders/${UUID(214)}?tab=lines`],
      ['Your order 15', 'sizes', 1, 'Race suit', `${PREFIX}/orders/${UUID(215)}?tab=lines`],
      ['label', 'Your order 8'],
    ])
  })

  it('the server says what may still be asked, and a product is asked once', () => {
    const suit = { product: { code: 'SEED-SUIT' } }
    const read = readOf([
      // One leather only, or already in work: the line has none, and nobody asks.
      row(21, { lines: [line(1, { material: null, toTell: [] }), line(2, { material: null, toTell: [] })] }),
      // The same product four times: one product, by its name.
      row(22, { lines: [1, 2, 3, 4].map((n) => line(n, { ...suit, material: null, toTell: ['leather'] })) }),
      row(23, { lines: [line(1, { ...suit, sizes: null, toTell: ['sizes'] }), line(2, { sizes: null, toTell: ['sizes'], product: { code: 'SEED-JACKET' } })] }),
    ])
    expect(orderWaitsOf(read, PREFIX, 'en').map((entry) => (entry.kind === 'detail' ? [entry.number, entry.open, entry.lines, entry.what] : entry.kind))).toEqual([
      ['Your order 22', 'leather', 1, 'Race suit'],
      ['Your order 23', 'sizes', 2, null],
    ])
  })

  const ask = (n: number, kind: Ask['kind'], orderId: string | null): Ask => ({ id: UUID(600 + n), version: 1, kind, name: null, about: '#14', question: '', files: [], order: orderId ? { kind: 'order', id: orderId } : null, withChanges: false })

  it('what needs a yes: the pictures together, a question its own row; its task and its order do not say it again', () => {
    const read = readOf([row(14, { waitCounts: { forYou: 3, onOther: 0 } }), row(13, { waitCounts: { forYou: 1, onOther: 0 } })])
    const asks = [ask(1, 'ARTWORK', UUID(214)), ask(2, 'PROOF', UUID(214)), ask(3, 'REPROMISE', UUID(214))]
    const tasks = taskWaitsOf([{ rows: asks.map((entry) => ({ id: `t${entry.id}`, kind: 'APPROVE', href: `${PREFIX}/open/ApprovalRequest/${entry.id}` })) }])
    const waits = homeWaitsOf({ orders: read, tasks, asks, about: [UUID(214), UUID(214), UUID(214)], prices: { count: 3, year: 2027 }, deposits: [{ depositRequestId: 'd1', orderId: UUID(213), dueDate: '2026-12-28', daysLate: 0 }], prefix: PREFIX, locale: 'en' })
    expect(waits.looks.map((entry) => entry.kind)).toEqual(['ARTWORK', 'PROOF'])
    expect(waits.rows.map((entry) => entry.kind)).toEqual(['question', 'prices', 'deposit'])
    expect(waits.rows.flatMap((entry) => ('href' in entry ? [entry.href] : []))).toEqual([`${PREFIX}/agreed-prices?year=2027`, `${PREFIX}/documents?deposit=d1`])
    expect(waits.count).toBe(2 + 1 + 3 + 1)
    // Who may not change a line is not asked for its leather: the page behind it would only say no.
    const open = readOf([row(23, { lines: [line(1, { material: null, toTell: ['leather'] })] })])
    expect(homeWaitsOf({ orders: open, tasks: [], prefix: PREFIX, locale: 'en' }).rows.map((entry) => entry.kind)).toEqual(['detail'])
    expect(homeWaitsOf({ orders: open, tasks: [], prefix: PREFIX, locale: 'en', mayTell: false }).rows).toEqual([])
    // One that waits with an answer already is said by nobody: its order does not count it again.
    expect(homeWaitsOf({ orders: readOf([row(14, { waitCounts: { forYou: 1, onOther: 0 } })]), tasks: [], asks: [], about: [UUID(214)], prefix: PREFIX, locale: 'en' })).toEqual({ looks: [], rows: [], count: 0 })
    // One deposit, one row: its task is the same thing. The task of another deposit, not in the list, stays.
    const pay = (id: string, depositRequestId: string) => ({ id, kind: 'PAY_INVOICE', href: `${PREFIX}/open/SalesOrder/${UUID(213)}`, depositRequestId })
    const paying = homeWaitsOf({ orders: read, tasks: taskWaitsOf([{ rows: [pay('p1', 'd1'), pay('p2', 'd2')] }]), asks: [], deposits: [{ depositRequestId: 'd1', orderId: UUID(213), dueDate: '2026-12-28', daysLate: 0 }], prefix: PREFIX, locale: 'en' })
    expect(paying.rows.filter((entry) => entry.kind === 'deposit' || entry.kind === 'task').map((entry) => entry.key)).toEqual(['deposit:d1', 'task:p2'])
    // The asks could not be read: their tasks stay, nothing that waits is lost.
    expect(homeWaitsOf({ orders: null, tasks, prefix: PREFIX, locale: 'en' }).rows).toHaveLength(3)
  })

  it('six orders in work, the late ones first; the drafts are a number, never a card', () => {
    const many = readOf([row(31, { kind: 'DRAFT', life: 'DRAFT', status: null }), ...[1, 2, 3, 4, 5, 6, 7].map((n) => row(n)), row(8, { life: 'IN_PRODUCTION', status: 'IN_PRODUCTION', waits: [{ kind: 'LATE', count: null }] })])
    const work = workOf(many, PREFIX, 'en')
    expect([work.all, work.drafts, work.cards.length, work.cards[0]!.number]).toEqual([8, 1, 6, 'Your order 8'])
  })

  it('a phone’s first line is the newest order the customer gave: the highest of its own numbers, never a draft', () => {
    const newest = newestOf(readOf([row(31, { kind: 'DRAFT', life: 'DRAFT', status: null }), row(3), row(9), row(7)]), PREFIX, 'en')
    expect([newest?.number, newest?.href]).toEqual(['Your order 9', expect.stringContaining('/orders/')])
    expect(newestOf(readOf([row(31, { kind: 'DRAFT', life: 'DRAFT', status: null })]), PREFIX, 'en')).toBeNull()
    expect(newestOf(null, PREFIX, 'en')).toBeNull()
  })

  it('the task list in reading order: an approval names its request only where it is answered here; an order’s task shows its picture; a done row counts no more', () => {
    const groups = [
      { rows: [{ id: 't1', kind: 'RECONFIRM_ORDER', href: `${PREFIX}/open/ApprovalRequest/${UUID(1)}#task:t1` }] },
      { rows: [{ id: 't2', kind: 'UPLOAD_DOCUMENT', href: `${PREFIX}/open/SalesOrder/${UUID(40)}#task:t2`, done: { canUndo: true } }, { id: 't3', kind: 'ANSWER_MESSAGE', href: `${PREFIX}/open/Quote/${UUID(41)}` }] },
    ]
    const rows = taskWaitsOf(groups)
    expect(rows.map((entry) => (entry.kind === 'task' ? [entry.task.id, entry.approval, entry.picture] : null))).toEqual([
      ['t1', UUID(1), null],
      ['t2', null, { source: 'customerOrder', id: UUID(40) }],
      ['t3', null, null],
    ])
    expect(taskWaitsOf(groups, false).every((entry) => entry.kind === 'task' && entry.approval === null)).toBe(true)
    expect(waitingCountOf(rows)).toBe(2)
    expect(waitingCountOf([...orderWaitsOf(readOf([row(8, { waits: [{ kind: 'SEND_LABEL', count: 1 }] })]), PREFIX, 'en'), ...rows])).toBe(3)
  })

  // N14 (owner round 2026-12-17, Session 3; contract § 9.5): ONE number — the orders' windows, the lists' chips and Home.
  it('N14: an order with more that waits than its own rows gets one row that opens its window; what can wait is shown last and not counted', () => {
    const read = readOf([
      row(14, { lines: [line(1, { material: null })], waitCounts: { forYou: 0, onOther: 2 } }), // only a detail: listed, not counted
      row(8, { waits: [{ kind: 'SEND_LABEL', count: null }], waitCounts: { forYou: 2, onOther: 0 } }), // the label has its row: one more
      row(40, { waitCounts: { forYou: 1, onOther: 0 } }), // its one wait is the task below
      row(11, { waitCounts: { forYou: 1, onOther: 0 } }), // its one wait is the approval below, matched by the customer's number
      row(5, { waitCounts: { forYou: 3, onOther: 0 } }), // payments and files: no row of their own here
    ])
    const tasks = taskWaitsOf([
      { rows: [{ id: 't1', kind: 'UPLOAD_DOCUMENT', href: `${PREFIX}/open/SalesOrder/${UUID(240)}#task:t1` }] },
      { rows: [{ id: 't2', kind: 'RECONFIRM_ORDER', href: `${PREFIX}/open/ApprovalRequest/${UUID(1)}`, yours: { kind: 'ORDER' as const, seq: 11, words: { en: 'Your order 11', it: 'Il vostro ordine 11' } } }] },
    ])
    const { rows, count } = homeWaitsOf({ orders: read, tasks, prefix: PREFIX, locale: 'en' })
    expect(rows.map((entry) => entry.key)).toEqual([expect.stringContaining('label:'), expect.any(String), expect.any(String), `order:${UUID(208)}`, `order:${UUID(205)}`, expect.any(String)])
    expect(rows.at(-1)!.kind).toBe('detail')
    expect(rows.flatMap((entry) => (entry.kind === 'order' ? [[entry.count, entry.more, entry.href]] : []))).toEqual([
      [1, true, `${PREFIX}/orders/${UUID(208)}?waits=1`],
      [3, false, `${PREFIX}/orders/${UUID(205)}?waits=1`],
    ])
    expect(count).toBe(read.items.reduce((sum, entry) => sum + (entry.waitCounts?.forYou ?? 0), 0))
    expect(count).toBe(waitingCountOf(rows))
    // a task just marked done: one less, and its order's row does not say "1 more" for it
    const done = taskWaitsOf([{ rows: [{ id: 't1', kind: 'UPLOAD_DOCUMENT', href: `${PREFIX}/open/SalesOrder/${UUID(240)}#task:t1`, done: { canUndo: true } }] }])
    expect(homeWaitsOf({ orders: readOf([row(40, { waitCounts: { forYou: 1, onOther: 0 } })]), tasks: done, prefix: PREFIX, locale: 'en' })).toMatchObject({ count: 0, rows: [{ kind: 'task' }] })
  })

  it('N14: more orders than one read holds — the server’s `orders.waits_for_you` is the number; an older server without counts: the rows alone', async () => {
    const read = readOf([row(5, { waitCounts: { forYou: 3, onOther: 0 } })], { count: 250 })
    expect(homeWaitsOf({ orders: read, tasks: [], prefix: PREFIX, locale: 'en', allOrders: 9 }).count).toBe(9)
    expect(homeWaitsOf({ orders: read, tasks: [], prefix: PREFIX, locale: 'en', allOrders: null }).count).toBe(3)
    expect(homeWaitsOf({ orders: readOf([row(5)]), tasks: [], prefix: PREFIX, locale: 'en' })).toEqual({ looks: [], rows: [], count: 0 })
    const api = { get: async (path: string, options: { schema: { parse: (value: unknown) => unknown } }) => (expect(path).toBe('/portal/home'), options.schema.parse({ counts: [{ key: 'orders.in_work', area: 'ORDERS', words: {}, value: 4 }, { key: 'orders.waits_for_you', area: 'ORDERS', words: {}, value: 9 }] })) } as unknown as ApiClient
    expect(await fetchOrdersWait(api)).toBe(9)
    const page = readFileSync(new URL('./CustomerHome.tsx', import.meta.url), 'utf8')
    expect(page).toContain("if (value.items.filter((row) => row.kind !== 'DRAFT').length >= value.count) return setAllOrders(null)")
  })

  it('N14: the case with more that waits, drawn: the number and the rows say the same, in both languages', () => {
    const en = textOf(caseHtml('lm-order-waits', 'en'))
    expect(en).toMatch(/Waiting for you 4 4 things wait for you/)
    expect(en).toContain('2 things wait for you Your order 10 · Knee sliders 2027')
    expect(en).toContain('1 more thing waits for you Your order 8 · Rain covers')
    expect(textOf(caseHtml('lm-order-waits', 'it'))).toContain('1 altra cosa vi aspetta Il vostro ordine 8 · Rain covers')
  })
})

// owb-po-lm1c: the words of a task row and its order's picture.
describe('a task row (owb-po-lm1c)', () => {
  it('"Accept quote —" (a record with no number of its own) reads "Accept quote"; the record under it only when the title does not say it', () => {
    expect(taskWordsOf({ title: 'Accept quote —', record: '—' })).toEqual({ title: 'Accept quote', record: null, order: null })
    expect(taskWordsOf({ title: 'Accept quote ', record: '' })).toEqual({ title: 'Accept quote', record: null, order: null })
    expect(taskWordsOf({ title: 'Accept quote #3', record: '#3' })).toEqual({ title: 'Accept quote #3', record: null, order: null })
    expect(taskWordsOf({ title: 'Review the revised order', record: '#42 · version 2' })).toEqual({ title: 'Review the revised order', record: '#42 · version 2', order: null })
    // A title whose own words end with a dash but names its record keeps them.
    expect(taskWordsOf({ title: 'Answer — #38', record: '#38' })).toEqual({ title: 'Answer — #38', record: null, order: null })
  })

  // owb-po-lm1d: a task of an order names the order first under its title, as the prototype's rows ("Your order 14 · …").
  it('a task of an order: the order first ("#14" → order 14, the rest of the label after it); a quote or a request is no order', () => {
    const order = (href: string, record: string, title = 'Upload the document') => taskWordsOf({ title, record, href })
    expect(order(`${PREFIX}/open/SalesOrder/${UUID(40)}#task:a`, '#40', 'Upload the document we asked for on #40')).toEqual({ title: 'Upload the document we asked for on #40', record: null, order: { no: 40 } })
    expect(order(`${PREFIX}/open/SalesOrderLine/${UUID(41)}`, '#12 · line 30')).toEqual({ title: 'Upload the document', record: 'line 30', order: { no: 12 } })
    expect(order(`${PREFIX}/open/SalesOrderAmendment/${UUID(42)}`, '#42 · version 2').order).toEqual({ no: 42 })
    expect(order(`${PREFIX}/open/Shipment/${UUID(43)}`, '#7').order).toEqual({ no: 7 })
    expect(order(`${PREFIX}/orders/${UUID(44)}`, '—', 'Answer —')).toEqual({ title: 'Answer', record: null, order: { no: null } })
    expect(order(`${PREFIX}/open/Quote/${UUID(45)}`, '—', 'Accept quote —')).toEqual({ title: 'Accept quote', record: null, order: null })
    expect(order(`${PREFIX}/orders/requests/${UUID(46)}`, '#3', 'Answer request #3').order).toBeNull()
  })

  it('a task whose link names an order draws that order’s picture (the API’s /open/SalesOrder/<id> or the order page /orders/<id>)', () => {
    const rows = taskWaitsOf([{ rows: [{ id: 'a', kind: 'UPLOAD_DOCUMENT', href: `${PREFIX}/open/SalesOrder/${UUID(40)}#task:a` }, { id: 'b', kind: 'ANSWER_MESSAGE', href: `${PREFIX}/orders/${UUID(41)}?tab=files` }, { id: 'c', kind: 'ANSWER_MESSAGE', href: `${PREFIX}/orders/requests/${UUID(42)}` }, { id: 'd', kind: 'ACCEPT_QUOTE', href: `${PREFIX}/open/Quote/${UUID(43)}` }] }])
    expect(rows.map((entry) => (entry.kind === 'task' ? entry.picture : 'x'))).toEqual([{ source: 'customerOrder', id: UUID(40) }, { source: 'customerOrder', id: UUID(41) }, null, null])
  })
})

// owr-s2-31 (look S2-23b) → owr-s2-36 step 6 (owr-s3-21 § 4; pins moved): an approval row on the server's OWN words — `yours` ("Your order
// 11", the picture) and `detail` ("revision 1"); the work-around that read the label back (approvalLabelOf, labelPartIn) is gone.
describe('an approval task on the server\'s own words (owr-s2-36)', () => {
  const href = `${PREFIX}/open/ApprovalRequest/${UUID(11)}#task:r`
  const yours = (seq: number, kind: 'ORDER' | 'QUOTE' | 'REQUEST' = 'ORDER') => ({ kind, seq, words: { en: `Your order ${seq}`, it: `Il vostro ordine ${seq}` } })
  it('a revised order: the title without the label that ends it, then the server\'s "Your order 11" and its detail, in the reader\'s language', () => {
    const en = 'Revised order · #11 · version 1'
    const detail = { en: 'version 1', it: 'versione 1' }
    expect(taskWordsOf({ title: `Re-confirm the changed order ${en}`, record: en, href, yours: yours(11), detail }, 'en')).toEqual({ title: 'Re-confirm the changed order', record: 'version 1', order: { no: 11 }, name: 'Your order 11' })
    const it = 'Ordine modificato · #11 · versione 1'
    expect(taskWordsOf({ title: `Riconferma l’ordine modificato ${it}`, record: it, href, yours: yours(11), detail }, 'it')).toEqual({ title: 'Riconferma l’ordine modificato', record: 'versione 1', order: { no: 11 }, name: 'Il vostro ordine 11' })
    // a design proof of a line: detail "line 30"; a counter-offer: no detail
    expect(taskWordsOf({ title: 'Approve Design proof · #12 · line 30', record: 'Design proof · #12 · line 30', href, yours: yours(12), detail: { en: 'line 30', it: 'riga 30' } }, 'en')).toEqual({ title: 'Approve', record: 'line 30', order: { no: 12 }, name: 'Your order 12' })
    expect(taskWordsOf({ title: 'Approve Counter-offer · #7', record: 'Counter-offer · #7', href, yours: yours(7), detail: null }, 'en')).toEqual({ title: 'Approve', record: null, order: { no: 7 }, name: 'Your order 7' })
    // a sample on a quote: the customer's own quote — named, never an order (no picture of an order)
    expect(taskWordsOf({ title: 'Approve Sample · Q#3', record: 'Sample · Q#3', href, yours: { kind: 'QUOTE', seq: 3, words: { en: 'Your quote 3', it: 'La vostra offerta 3' } }, detail: null }, 'en')).toEqual({ title: 'Approve', record: null, order: null, name: 'Your quote 3' })
  })

  it('no number of the customer\'s (yours: null), an older read (absent) or another kind of task: the task\'s own words, nothing read back', () => {
    expect(taskWordsOf({ title: 'Approve Concession · concession 2', record: 'Concession · concession 2', href, yours: null, detail: { en: 'concession 2', it: 'concessione 2' } }, 'en')).toEqual({ title: 'Approve Concession · concession 2', record: null, order: null })
    // an older read: no yours — the words as the API sends them (since owr-s3-21 in the reader's language), never parsed into an order
    expect(taskWordsOf({ title: 'Re-confirm the changed order Revised order · #11 · version 1', record: 'Revised order · #11 · version 1', href }, 'en')).toEqual({ title: 'Re-confirm the changed order Revised order · #11 · version 1', record: null, order: null })
    // another kind keeps its sentence whole ("…on #40": the label is part of it); its order still comes from its own link
    expect(taskWordsOf({ title: 'Upload the document we asked for on #40', record: '#40', href: `${PREFIX}/open/SalesOrder/${UUID(40)}`, yours: yours(40), detail: null }, 'en')).toEqual({ title: 'Upload the document we asked for on #40', record: null, order: { no: 40 } })
    // no locale: as before
    expect(taskWordsOf({ title: 'Re-confirm Revised order · #11', record: 'Revised order · #11', href, yours: yours(11) })).toEqual({ title: 'Re-confirm Revised order · #11', record: null, order: null })
  })

  it('the work-around is gone: no label read back, none of its words', () => {
    const model = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    for (const gone of ['approvalLabelOf', 'labelPartIn', 'LABEL_WORDS', 'ORDER_APPROVALS', "it: 'versione'", "it: 'riga'", "it: 'concessione'"]) expect(model, gone).not.toContain(gone)
  })

  it('the order\'s picture: the customer\'s own ORDER the server names, found among Home\'s own orders (never another order, never read anew)', () => {
    const read = readOf([row(11, { subject: 'Club jackets' }), row(12, { kind: 'REQUEST', life: 'SENT', status: 'REQUESTED', page: { kind: 'request', id: UUID(312) } })])
    const groups = [{ rows: [
      { id: 'r', kind: 'RECONFIRM_ORDER', href, yours: yours(11) },
      { id: 's', kind: 'RECONFIRM_ORDER', href, yours: yours(12) }, // 12 is a sent order here: no order 12 to show
      { id: 'q', kind: 'APPROVE', href, yours: yours(11, 'QUOTE') }, // a quote's number is no order's
      { id: 'n', kind: 'APPROVE', href, yours: null }, // no number of the customer's
      { id: 'o', kind: 'RECONFIRM_ORDER', href }, // an older read: none
      { id: 'x', kind: 'RECONFIRM_ORDER', href, yours: yours(99) }, // not among Home's orders
    ] }]
    expect(taskWaitsOf(groups, true, read).map((entry) => (entry.kind === 'task' ? entry.picture : 'x'))).toEqual([{ source: 'customerOrder', id: UUID(211) }, null, null, null, null, null])
    expect(taskWaitsOf(groups, true, null).every((entry) => entry.kind === 'task' && entry.picture === null)).toBe(true)
    const home = readFileSync(new URL('./CustomerHome.tsx', import.meta.url), 'utf8')
    expect(home).toContain('taskWaitsOf(tasks.model.groups, seesApprovals, seesOrders ? orders.value : null)')
    const view = readFileSync(new URL('./view/CustomerHomeView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('const said = taskWordsOf(task, locale)')
  })

  it('the quote that answers a sent order: one row with that order\'s picture, counted once', () => {
    const asked = row(12, { kind: 'REQUEST', life: 'SENT', status: 'REQUESTED', page: { kind: 'request', id: UUID(312) }, waitCounts: { forYou: 1, onOther: 0 } })
    const read = readOf([asked])
    const task = { id: 'o', kind: 'ACCEPT_QUOTE', href: `${PREFIX}/open/PortalOrderRequest/${UUID(312)}#task:o`, yours: yours(12) }
    const tasks = taskWaitsOf([{ rows: [task] }], true, read)
    expect(tasks).toEqual([expect.objectContaining({ kind: 'task', approval: null, picture: expect.objectContaining({ id: UUID(312) }) })])
    const waits = homeWaitsOf({ orders: read, tasks, prefix: PREFIX, locale: 'en' })
    expect(waits.rows.filter((entry) => entry.kind !== 'detail').map((entry) => entry.kind)).toEqual(['task'])
    expect(waits.count).toBe(1)
    // Before the task is made, or after: the order's own row says it.
    expect(homeWaitsOf({ orders: read, tasks: [], prefix: PREFIX, locale: 'en' })).toMatchObject({ count: 1 })
  })

  it('the frame passes the two fields through to its rows (absent on an older read: not set)', () => {
    const base = { id: 'a', kind: 'RECONFIRM_ORDER', verb: { it: 'Riconferma', en: 'Re-confirm' }, words: { it: 'Riconferma', en: 'Re-confirm' }, record: { type: 'ApprovalRequest', id: UUID(11), label: 'Revised order · #11 · version 1' }, dueAt: null, due: 'NONE' as const, askedBy: null, status: 'OPEN', area: 'orders', version: 1, link: `/open/ApprovalRequest/${UUID(11)}`, canMarkDone: false, canUndo: false }
    const [withFields] = taskGroupsOf([{ ...base, yours: yours(11), detail: { en: 'version 1', it: 'versione 1' } }], 'en', PREFIX)[0]!.rows
    expect(withFields).toMatchObject({ yours: yours(11), detail: { en: 'version 1', it: 'versione 1' } })
    const [older] = taskGroupsOf([base], 'en', PREFIX)[0]!.rows
    expect(older).not.toHaveProperty('yours')
    expect(older).not.toHaveProperty('detail')
  })

  it('the design case: the revised order\'s row says what to do in English, its order first, no Italian word on the English page', () => {
    const en = textOf(caseHtml('lm-tasks', 'en'))
    expect(en).toContain('Re-confirm the changed order Your order 42 · version 2 · Due today')
    expect(en).not.toMatch(/Ordine modificato|versione/)
    const it = textOf(caseHtml('lm-tasks', 'it'))
    expect(it).toContain('Il vostro ordine 42 · versione 2')
    expect(it).not.toMatch(/Revised order|version 2/)
  })
})

describe('the band', () => {
  it('"Good morning, <first name>" by the site’s hour; no Updated pill, no ⋯ item of the page’s own; New order for who may start one', () => {
    expect([greetingKeyOf(0), greetingKeyOf(11), greetingKeyOf(12), greetingKeyOf(17), greetingKeyOf(18), greetingKeyOf(23)]).toEqual(['band.morning', 'band.morning', 'band.afternoon', 'band.afternoon', 'band.evening', 'band.evening'])
    const t = (key: string, params?: Readonly<Record<string, string | number>>) => `${key}${params ? JSON.stringify(params) : ''}`
    const band = homeBandOf({ t, name: 'Bianca', hour: 9, ordersKey: true })
    expect(band.title).toBe('band.morning{"name":"Bianca"}')
    expect(band.status).toBeNull()
    expect(band.actions).toEqual([])
    expect(homeBandOf({ t, name: 'Bianca', hour: 9, ordersKey: true, newOrder: { href: '/x', icon: null } }).actions).toMatchObject([{ href: '/x', variant: 'primary', phone: 'none' }])
    expect(band.more).toEqual([])
    expect(band.keys?.map((entry) => entry.keys.join(' '))).toEqual(['g o', 'J K'])
    expect(homeBandOf({ t, name: 'Bianca', hour: 9, ordersKey: false }).keys?.map((entry) => entry.keys.join(' '))).toEqual(['J K'])
    // 07:30 UTC is 08:30 in Rome in winter (morning), 16:30 UTC is 17:30 (afternoon).
    expect(hourIn(new Date('2026-11-28T07:30:00.000Z'), 'Europe/Rome')).toBe(8)
    expect(hourIn(new Date('2026-11-28T16:30:00.000Z'), 'Europe/Rome')).toBe(17)
  })
})

describe('the Approve pop-up', () => {
  it('Approve and Review rows name their request; every other row keeps its own verb', () => {
    expect(approvalOfTask({ kind: 'APPROVE', href: `/p/X/open/ApprovalRequest/${UUID(1)}#task:t` })).toBe(UUID(1))
    expect(approvalOfTask({ kind: 'RECONFIRM_ORDER', href: `/p/X/open/ApprovalRequest/${UUID(2)}` })).toBe(UUID(2))
    expect(approvalOfTask({ kind: 'UPLOAD_DOCUMENT', href: `/p/X/open/ApprovalRequest/${UUID(3)}` })).toBeNull()
    expect(approvalOfTask({ kind: 'APPROVE', href: `/p/X/open/SalesOrder/${UUID(4)}` })).toBeNull()
    const groups = [{ rows: [{ kind: 'RECONFIRM_ORDER', href: `/open/ApprovalRequest/${UUID(1)}` }, { kind: 'UPLOAD_DOCUMENT', href: '/open/SalesOrder/x' }] }, { rows: [{ kind: 'APPROVE', href: `/open/ApprovalRequest/${UUID(2)}`, done: { canUndo: false } }, { kind: 'APPROVE', href: `/open/ApprovalRequest/${UUID(3)}` }] }]
    expect(approvalIds(groups)).toEqual([UUID(1), UUID(3)])
  })

  const page = (over: Partial<ApprovalRead['request']> = {}, may: Partial<ApprovalRead['may']> = {}): ApprovalRead => ({
    request: { id: UUID(1), kind: 'PROOF', label: 'SO-2026-0042 · line 2', question: 'Check the names.', from: { companyName: 'Pelletteria Esempio' }, dueAt: '2026-11-10T16:00:00.000Z', status: 'OPEN', answer: null, version: 1, ...over },
    content: { facts: [], revisedOrder: null },
    files: [],
    may: { answer: true, withChanges: true, ...may },
    locale: 'en',
  })

  it('the decisions the kind allows, words where the answer needs them, the checks in order', () => {
    expect(decisionsOf(page())).toEqual(['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED'])
    expect(decisionsOf(page({}, { withChanges: false }))).toEqual(['APPROVED', 'REFUSED'])
    expect(commentNeeded('APPROVED')).toBe(false)
    expect(commentNeeded('REFUSED')).toBe(true)
    expect(answerProblem(null, '')).toEqual({ key: 'approve.problem.choose', field: 'decision' })
    expect(answerProblem('REFUSED', '  ')).toEqual({ key: 'approve.problem.why', field: 'comment' })
    expect(answerProblem('APPROVED_WITH_CHANGES', '')).toEqual({ key: 'approve.problem.what', field: 'comment' })
    expect(answerProblem('APPROVED', 'x'.repeat(4001))).toEqual({ key: 'approve.problem.long', field: 'comment' })
    expect(answerProblem('APPROVED', '')).toBeNull()
  })

  it('refusals in our words; a request answered or closed holds the answer; the title never shows the API’s English', () => {
    expect(answerRefusal('conflict')).toEqual({ key: 'approve.problem.changed', reload: true })
    expect(answerRefusal('not_found')).toEqual({ key: 'approve.problem.gone', gone: true })
    expect(answerRefusal(null)).toEqual({ key: 'approve.problem.internal' })
    expect(requestHeld(page())).toBeNull()
    expect(requestHeld(page({ status: 'APPROVED' }, { answer: false }))).toBe('held.answered')
    expect(requestHeld(page({ status: 'WITHDRAWN' }, { answer: false }))).toBe('held.closed')
    expect(referenceOf('SO-2026-0042 · line 2')).toBe('SO-2026-0042')
    const t = (key: string, params?: Readonly<Record<string, string | number>>) => `${key}${params ? JSON.stringify(params) : ''}`
    expect(approvalTitle(page(), t)).toBe('approve.title{"kind":"kind.PROOF","label":"SO-2026-0042"}')
  })
})

// ── the design cases, drawn as the page draws them ──────────────────────────────────────────────────────────────────────
const KEY = /\b(band|keys|state|tiles|work|waiting|verb|held|kind|status|approve|start)\.[a-zA-Z_-]+/
const caseHtml = (id: string, locale: 'it' | 'en') => {
  const entry = designScreen.cases.find((item) => item.id === id)
  if (!entry) throw new Error(`no case ${id}`)
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
}
/** The page's text without its tags (the words a person reads, in order). */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '’').replace(/\s+/g, ' ')

describe('SCR-183 design cases (owb-po-lm1)', () => {
  it('every case draws in Italian and English with no raw key and made-up data only', () => {
    expect(designScreen.cases.length).toBeGreaterThanOrEqual(15)
    for (const locale of ['it', 'en'] as const) {
      for (const entry of designScreen.cases) {
        const html = caseHtml(entry.id, locale)
        expect(html, `${entry.id} (${locale})`).not.toMatch(KEY)
        expect(html, `${entry.id} (${locale})`).toContain('main-content')
        expect(html).not.toMatch(/@(?!example\b)[a-z0-9-]+\.(com|it|eu)\b/)
      }
    }
  })

  it('on the first day: three doors in place of tiles that say 0, and where the first order will stand', () => {
    const html = caseHtml('first-day', 'en')
    for (const words of ['Start here', 'Send your first order', 'Say hello to the factory', 'Add a colleague', 'No order yet. Your first one stands here, with its picture and its place in the factory.']) expect(html, words).toContain(words)
    // The page itself: the phone's bar at its foot always holds New order.
    const page = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
    expect(page).toContain('Start here')
    for (const words of ['data-tile', 'Nothing waits for you', '>New order<', 'nds-btn primary lg']) expect(page, words).not.toContain(words) // no second button for the first order
    expect(isFirstDay({ count: 0, items: [], chips: [] } as unknown as HomeOrdersRead)).toBe(true)
    expect(isFirstDay({ count: 1, items: [], chips: [] } as unknown as HomeOrdersRead)).toBe(false)
    expect(isFirstDay(null)).toBe(false)
  })

  it('the greeting with New order, then what waits, the three tiles, the orders in work — in that order, one column', () => {
    const html = caseHtml('lm-home', 'en')
    const text = textOf(html)
    expect(text).toContain('Good morning, Anna')
    expect(text).toMatch(/Waiting for you 1 .*3 In work .*1 Shipped .*1 Delivered/) // what can wait is not counted
    for (const chip of ['OPEN', 'SHIPPED', 'DELIVERED']) expect(html).toContain(`href="${PREFIX}/orders?chip=${chip}"`)
    expect(html).toContain(`href="${PREFIX}/orders/new"`)
    expect(text).toMatch(/Your order 14 Race suits 2027 .*Confirmed/)
    expect(text).toMatch(/Your order 13 Team suit — rider 19 .*Patch &amp; print .*Late/)
    expect(text).toContain('Race suit: which leather?')
    expect(text).toContain('Your order 14 · You can do it later. The work goes on.')
    expect(text).toContain('Send the shipping label')
    expect(text).toContain('Your order 8 · Your order waits at our warehouse.')
    const at = (words: string) => text.indexOf(words)
    expect(at('Waiting for you 1 1 thing waits for you')).toBeLessThan(at('In work'))
    expect(at('In work')).toBeLessThan(at('Your orders in work'))
    expect(at('Send the shipping label')).toBeLessThan(at('Can wait: tell us when you can'))
    expect(at('Can wait: tell us when you can')).toBeLessThan(at('Race suit: which leather?'))
    // What the Home no longer holds (search is the top bar's; drafts on Orders; documents on Documents; chat OUT).
    for (const gone of ['Find anything', 'A question for us', 'Draft orders', 'At a glance', 'New documents', 'Your next deliveries', 'Invoices to pay', 'Updated ']) expect(text, gone).not.toContain(gone)
    // The legal block stays: the frame's foot (the law asks for it).
    expect(text).toContain('Registered office')
  })

  it('while it is read: the tiles and the orders come with the card above them, grey rows until then; "Still loading…" has its line from the start', () => {
    const loading = caseHtml('loading', 'en')
    const group = loading.indexOf('<div class="fw-stand-still fw-still-group is-first"><span hidden="" class="fw-first-read"></span>')
    expect(loading.indexOf('id="fw-pch-waiting"')).toBeLessThan(group)
    for (const under of ['class="fw-pch-kpis"', 'id="fw-pch-work"']) expect(loading.indexOf(under), under).toBeGreaterThan(group)
    expect(loading).toContain('<span class="fw-pch-sub"><span class="fw-kept-place" aria-hidden="true" inert="">Still loading…</span></span>')
    // All of it is there: nothing is held any more.
    const ready = caseHtml('lm-home', 'en')
    expect(ready).toContain('<div class="fw-stand-still fw-still-group">')
    expect(ready).not.toContain('fw-first-read')
    // The page and its style name the same time.
    const view = readFileSync(new URL('./view/CustomerHomeView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('const WAITS_MS = 2500')
    expect(readFileSync(new URL('./customer-home.css', import.meta.url), 'utf8')).toMatch(/\.fw-pch \{[^}]*--fw-still: 2\.5s;/)
  })

  it('the card waits for its late rows too (new prices, deposits, packages), not for ever; the page reads the packages, never the rows', () => {
    const page = readFileSync(new URL('./CustomerHome.tsx', import.meta.url), 'utf8')
    expect(page).toContain('|| packages.reading, LATE_ROWS_MS)')
    expect(page).toContain("late || states.includes('loading') ? 'loading'")
    expect(page).toContain('packages={packages.rows}')
    // The session says who sees prices: they are asked at once, not after another answer.
    expect(page).toContain("can('money.price') || frame.access?.role?.seesPrices === true")
    // A picture's words come with the page: a picture that came later made its card grow.
    expect(page).toContain('RECORD_PICTURE_NS, ...(packages ? [PACKAGES_NS] : [])')
  })

  // owb-po-lm1c: the look checker's second round (look/S1/home2-*).
  it('the cards’ chips say the life word alone at the DS md size, in production the department now; New order is lg; the quote row has no dangling dash', () => {
    const html = caseHtml('lm-home', 'en')
    // owr-s2-5 (R6 D2, pin moved): the shared chip draws Confirmed in the design's emerald (`is-emerald`)
    expect(html.match(/<span[^>]*data-life="CONFIRMED"[^>]*>/)?.[0]).toContain('class="nds-pill success md fw-sheet-st is-line is-emerald"')
    // owb-po-lm7 (S2's StateChip size md, #2229): the ONE shared chip draws it — the Home's own copy went.
    const view = readFileSync(new URL('./view/CustomerHomeView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('return <StateChip life={card.life} stage={card.stage} size="md" />')
    expect(view).not.toMatch(/lifeChipOf|<Pill tone=\{chip\.tone\}/)
    expect(html).toContain('data-dept="3"')
    expect(html).toContain('data-dept="8"')
    expect(html).not.toContain('data-life="IN_PRODUCTION"')
    expect(html.match(/<a[^>]*orders\/new"[^>]*>/)?.[0]).toContain('class="nds-btn primary lg"')
    const before = caseHtml('lm-before-confirm', 'en')
    expect(before).not.toContain('data-life="DRAFT"')
    expect(before).toContain('data-life="SENT"')
    expect(textOf(before)).not.toContain('Waits for approval')
    const tasks = textOf(caseHtml('lm-tasks', 'en'))
    expect(tasks).toContain('Say yes or no to quote Overdue since')
    expect(tasks).not.toContain('Say yes or no to quote —')
    // owb-po-lm1d: a task of an order says the order first, then its due words.
    expect(tasks).toContain('Upload the document we asked for on #40 Your order 40 · Overdue since')
    expect(textOf(caseHtml('lm-tasks', 'it'))).toContain('Il vostro ordine 40 · Scaduto dal')
    // owb-po-lm1d: every Waiting row has a 48 px picture at its left (the order's, or the empty picture: never an icon tile).
    const tasksHtml = caseHtml('lm-tasks', 'en')
    const rows = tasksHtml.split(/<li class="fw-pch-wrow(?: is-done)?">/).slice(1)
    expect(rows).toHaveLength(7)
    for (const row of rows) expect(row).toContain('fw-rpic fw-rpic-phone')
    expect(tasksHtml).toContain('aria-label="Say yes or no to quote has no picture yet"')
    expect(tasksHtml).not.toContain('fw-pch-wicon')
    expect(textOf(caseHtml('lm-tasks', 'it'))).toContain('Rispondete all’offerta Scaduto dal')
  })

  // owb-po-lm1b: the department bar on each card, the "All waiting" door in Waiting for you's head.
  it('each order card draws its department bar (names and tones by number); Waiting for you’s head has no "All waiting" (owr-s2-3) — it and en', () => {
    const html = caseHtml('lm-home', 'en')
    expect(html).toContain('aria-label="The route: 6 steps: Pattern done · Cutting done · Patch &amp; print here now · Stitching to come · Quality to come · Packing to come"')
    expect(html).toContain('aria-label="The route: 6 steps: Pattern to come · Cutting to come · Patch &amp; print to come · Stitching to come · Quality to come · Packing to come"')
    expect(html).toContain('aria-label="The route: 5 steps: Design done · Molding here now · Assembly to come · Quality to come · Packing to come"')
    expect(html.match(/class="fw-pch-deptbar"/g)).toHaveLength(3)
    expect(html).toContain('class="fw-dept-tone-pink" data-state="NOW"')
    // owr-s2-3 (P5, pin moved; prototype portal.js:40): Waiting for you's head has no "All waiting" door any more (the page is in the menu)
    expect(html).not.toContain(`href="${PREFIX}/waiting"`)
    expect(caseHtml('lm-home', 'it')).not.toContain(`href="${PREFIX}/waiting"`)
    // A draft or a sent order has no bar; who may not open the Waiting for you page has no door.
    expect(caseHtml('lm-before-confirm', 'en').match(/class="fw-pch-deptbar"/g)).toHaveLength(3)
    const entry = designScreen.cases.find((item) => item.id === 'lm-home')!
    const model = entry.model('en')
    const noDoor = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['portal-customer-home', 'ds-words']) }, createElement(CustomerHomeView, { model: model.home })))
    expect(noDoor).not.toContain('/waiting"')
    expect(noDoor).toContain('fw-pch-deptbar')
  })

  it('empty: "No order in work." and "Nothing waits for you."; the tiles say 0 — it and en', () => {
    const en = textOf(caseHtml('lm-empty', 'en'))
    expect(en).toContain('No order in work.')
    expect(en).toContain('Nothing waits for you.')
    expect(en).toMatch(/0 In work .*0 Shipped .*0 Delivered/)
    const it = textOf(caseHtml('lm-empty', 'it'))
    expect(it).toContain('Nessun ordine in lavorazione.')
    expect(it).toContain('Non vi aspetta nulla.')
    expect(it).toContain('Buongiorno, Anna')
  })

  // owr-s2-31 (look S2-23b, moved on purpose): a draft says "Draft" (the Sheet's and the List's word), a sent order with no number of
  // its own yet "Your order"; no subject: "No subject yet".
  it('before Confirm the drafts are one link, a sent order "Your order"; the task list joins Waiting for you; a role without the order right has no New order', () => {
    const before = textOf(caseHtml('lm-before-confirm', 'en'))
    expect(before).toContain('1 draft')
    expect(before).not.toContain('Winter jackets')
    expect(caseHtml('lm-before-confirm', 'en')).toContain(`href="${PREFIX}/orders?chip=DRAFT"`)
    expect(before).toMatch(/Your order Club vests .*Sent/)
    expect(textOf(caseHtml('lm-before-confirm', 'it'))).toContain('1 bozza')
    expect(before).toContain('Vest: which sizes?')
    expect(before).not.toContain('Jacket: which leather?')
    const tasks = caseHtml('lm-tasks', 'en')
    expect(textOf(tasks)).toContain('Waiting for you 6') // N14 (pin moved): the detail that can wait is not counted
    expect(textOf(caseHtml('lm-task-done', 'en'))).toContain('Done. We are told.')
    expect(caseHtml('lm-designer', 'en')).not.toContain(`href="${PREFIX}/orders/new"`)
    const noOrders = textOf(caseHtml('lm-no-orders', 'en'))
    expect(noOrders).not.toContain('Your orders in work')
    expect(noOrders).not.toContain('In work')
    expect(noOrders).toContain('Waiting for you')
  })

  it('what needs a yes, drawn: one line, one button, the pictures; the window ticks them all and signs with the signed-in name', () => {
    const page = textOf(caseHtml('asks', 'en'))
    expect(page).toContain('5 designs need your yes. The factory waits for it. Look at all 5…')
    for (const words of ['A new date: is it fine for you?', '3 new prices for 2027', 'The deposit is open Your order 13']) expect(page, words).toContain(words)
    expect(page.indexOf('5 designs need your yes')).toBeLessThan(page.indexOf('In work'))
    expect(textOf(caseHtml('asks', 'it'))).toContain('5 disegni aspettano il vostro sì.')
  })

  it('the Italian page speaks Italian', () => {
    const it = textOf(caseHtml('lm-home', 'it'))
    expect(it).toContain('I vostri ordini in lavorazione')
    expect(it).toContain('Cosa vi aspetta')
    expect(it).toContain('Nuovo ordine')
    expect(it).toContain('Race suit: quale pelle?')
    expect(it).not.toContain('Your orders in work')
  })

  it('no case shows an office series, a price or a worker’s name (who asked is never said)', () => {
    const OFFICE_SERIES = /\b(?:SO|QT|INQ|RQ|SH)-\d{4}-\d{2,}/
    const APPROVAL_PAGES = new Set(['approve-revised', 'approve-revised-noprices'])
    for (const locale of ['it', 'en'] as const) {
      for (const entry of designScreen.cases.filter((item) => !APPROVAL_PAGES.has(item.id))) {
        const text = textOf(caseHtml(entry.id, locale))
        expect(text.match(OFFICE_SERIES)?.[0] ?? null, `${entry.id} (${locale})`).toBeNull()
        expect(text, `${entry.id} (${locale})`).not.toMatch(/€|EUR\s?\d/)
        if (entry.id !== 'preview') expect(text, `${entry.id} (${locale})`).not.toContain('Marta Verdi')
      }
    }
  })
})

// ── the brand wall (W05/W06/W08 for Home's one read) ────────────────────────────────────────────────────────────────────
describe('the brand wall', () => {
  it('customer B’s Home never moves with customer A’s orders and names nothing of A; a price in the answer is never read', async () => {
    const answer = (brand: BrandFixture, rows: Record<string, unknown>[]) => ({ asOf: '2026-11-28T09:00:00.000Z', seesPrices: true, chip: 'ALL', chips: [{ chip: 'ALL', count: rows.length, words: { it: 'Tutti', en: 'All' } }], count: rows.length, items: rows, live: { events: [] }, brand: brand.code })
    const sheetRow = (brand: BrandFixture, n: number, life: string) => ({
      kind: 'ORDER',
      id: `${brand.ids.order.slice(0, 24)}${String(500 + n).padStart(12, '0')}`,
      customerRef: brand.customerRef,
      subject: `${brand.tradeName} order ${n}`,
      number: null,
      yourNumber: { seq: n, words: { en: `Your order ${n}`, it: `Il vostro ordine ${n}` } },
      status: life === 'DELIVERED' ? 'DELIVERED' : 'CONFIRMED',
      life,
          netAmount: 123_400,
      currency: 'EUR',
      lines: [{ id: `${brand.ids.file.slice(0, 24)}${String(600 + n).padStart(12, '0')}`, seq: 1, model: { kind: 'OWN', words: `${brand.numbers.style} Racing jacket`, garmentType: null }, material: null, sizes: '50 × 2', pieces: 2, ownValues: {} }],
      waits: [{ kind: 'LATE', count: null }],
    })
    const world: Record<'alpha' | 'beta', Record<string, unknown>[]> = { alpha: [sheetRow(BRAND_ALPHA, 1, 'CONFIRMED')], beta: [sheetRow(BRAND_BETA, 1, 'CONFIRMED'), sheetRow(BRAND_BETA, 2, 'DELIVERED')] }
    // The portal's own client of one sign-in: it answers that customer's rows only, as the API's partner scope does.
    const apiOf = (key: 'alpha' | 'beta') =>
      ({
        get: async (path: string, options: { query: Record<string, unknown>; schema: { parse: (value: unknown) => unknown } }) => {
          if (path !== '/portal/sales-orders/sheet') throw new Error(`unexpected GET ${path}`)
          expect(options.query).toMatchObject({ chip: 'ALL', limit: 200 })
          return options.schema.parse(answer(key === 'alpha' ? BRAND_ALPHA : BRAND_BETA, world[key]))
        },
      }) as unknown as ApiClient
    const homeOf = async (key: 'alpha' | 'beta') => {
      const read = await fetchHomeOrders(apiOf(key), { drafts: true })
      const prefix = `/p/${key === 'alpha' ? BRAND_ALPHA.code : BRAND_BETA.code}`
      return { read, counts: orderCountsOf(read), cards: workCardsOf(read, prefix, 'en'), waits: orderWaitsOf(read, prefix, 'en') }
    }
    const before = await homeOf('beta')
    expect(before.counts).toEqual({ work: 1, shipped: 0, delivered: 1 })
    expect(before.waits).toHaveLength(1)
    // Customer A moves: three new orders, one delivered.
    world.alpha.push(sheetRow(BRAND_ALPHA, 2, 'CONFIRMED'), sheetRow(BRAND_ALPHA, 3, 'IN_PRODUCTION'), sheetRow(BRAND_ALPHA, 4, 'DELIVERED'))
    const after = await homeOf('beta')
    expect(after.counts).toEqual(before.counts)
    expect(after.cards).toEqual(before.cards)
    expect((await homeOf('alpha')).counts).toEqual({ work: 3, shipped: 0, delivered: 1 })
    expect(scanText(JSON.stringify(after), BRAND_ALPHA)).toEqual([])
    // The money wall: Home's own schema keeps no price, amount or currency of the answer.
    expect(JSON.stringify(after.read)).not.toMatch(/netAmount|currency|123400|seesPrices/)
    expect(Object.keys(homeOrdersSchema.shape)).not.toContain('seesPrices')
  })
})

// Moved here unchanged with F-PR-15's block (the Home tile it sat beside is gone; the e-mail topic is the frame's).
describe('e-mail topics', () => {
  it('topic PRODUCTION in the e-mail settings (B-PR-31): listed with its own name, not locked, a daily summary by default; the bell and mail words are the API’s', () => {
    expect(PARTNER_EMAIL_TOPICS).toContain('PRODUCTION')
    expect(isTransactional('PRODUCTION')).toBe(false)
    expect(backOnFrequency('PRODUCTION')).toBe('DAILY')
    // A daily default needs no note beside the setting (only an "as it happens" default says so).
    expect(emailTopicNoteKey({ topic: 'PRODUCTION', locked: false })).toBeNull()
    expect(TOPIC_WORDS.PRODUCTION).toEqual({ it: 'Produzione', en: 'Production' })
    // The production news a customer reads in its bell and mail: every kind the plan names, each in English and Italian.
    for (const key of ['cutting', 'at_risk', 'late', 'on_hold', 'hold_lifted', 'rush_accepted', 'countered', 'problem_answered', 'gate_passed', 'gate_started_before', 'qc_passed', 'qc_failed']) {
      const messageKey = `portal.production.${key}`
      for (const locale of ['it', 'en'] as const) expect(partnerSentence({ messageKey, recordLabel: '#12', params: { yourKind: 'ORDER', yourSeq: 12 } }, locale, 'Pelletteria Esempio', 'Europe/Rome'), messageKey).toMatch(locale === 'it' ? /vostro ordine 12/i : /your order 12/i)
    }
  })
})
