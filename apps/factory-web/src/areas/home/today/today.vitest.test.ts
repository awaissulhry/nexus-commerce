import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { listAddress, orderSheetTermsOf, recordAddress } from '../../../lib/records/record-links'
import { LENS_RULES } from '@nexus/factory-domain/insights/flow' // video fix PR-1 (O2)
import { NUMBER_RULES } from '@nexus/factory-domain/insights/reports/numbers' // video fix PR-1 (O2)
import { SHEET_FILTERS } from '../../sales/orders/list/office-sheet/api' // video fix PR-1 (O2)
import { LATE_ASK, tileTermOf } from '../../sales/orders/list/office-sheet/map' // video fix PR-1 (O2)
import { OFFICE_NAV, OFFICE_PAGES, officeNavFor } from '../../../shell/nav/office-nav'
import { approveQuote, decisionProblem, fetchFlow, fetchPanel, fetchQuoteReview, fetchToday, readProblem, rejectQuote } from './api'
import { designScreen } from './fixtures'
import { designScreen as printScreen } from './print/fixtures'
import { panelRow, queueItem } from './links'
import {
  decideKey,
  dueWords,
  freshCount,
  groupItems,
  newVerbsFor,
  nextAfter,
  nextReadAt,
  queueKey,
  rejectReasonProblem,
  tileCount,
  type TodayItem,
} from './model'
import { PANELS, panelPage, panelsFor, PanelShapeError } from './panels'
import { phraseText, sentenceText } from './words'
import { todayKeys } from './view/TodayView'
import { CODE_WORDS, EN_TEMPLATES, invoiceToIssueWords, mailToSortWords, orderPromiseWords, phrase, registerDutyWords, workOrderHeldWords } from '@nexus/factory-domain/insights/words'
import { createTranslator } from '../../../lib/i18n/messages'
// B-TH-239
import { fetchIncomingCounts } from './incoming/api'
import { catalogueOrderHref, countText, incomingLinesOf, incomingWants, mayReadIncoming } from './incoming/model'
import { firstUnreadHref, unreadRowsOf, withUnread, type FollowingRow } from './following/model'
import { sums } from '../../../lib/testing/sums'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function client(...answers: Array<() => Response>) {
  let index = 0
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => (answers[Math.min(index++, answers.length - 1)] ?? (() => json(500, {})))())
  const api = createApiClient({ baseUrl: '/api', fetch: fetch as unknown as typeof globalThis.fetch, company: 'DEMO', csrfToken: () => 'csrf-1' })
  const sent = (call = 0) => {
    const [url, init] = fetch.mock.calls[call]!
    return { url, method: init.method, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined }
  }
  return { api, fetch, sent }
}

const item = (key: string, extra: Partial<TodayItem> = {}): TodayItem => ({
  key,
  kind: 'ORDER_PROMISE',
  state: 'LATE',
  category: 'ALERT',
  severity: 'HIGH',
  severityWord: 'Urgent',
  group: 'NOW',
  record: { type: 'SalesOrder', id: `id-${key}`, label: `SO-${key}` },
  companyId: 'c1',
  siteId: null,
  partyId: 'p1',
  sentence: 'Order is late.',
  why: 'You manage it.',
  blocks: null,
  words: { sentence: { key: 'ORDER_PROMISE.LATE', params: { number: 'SO-1', customer: 'Shop', count: 2, promiseDate: '2026-10-27' } }, why: { key: 'why.ORDER_PROMISE.orders_manage', params: {} }, blocks: null },
  sentenceFigure: null,
  due: null,
  since: '2026-10-27T09:00:00.000Z',
  ageDays: 2,
  decide: 'OPEN',
  figures: null,
  condition: 'c'.repeat(32),
  actions: { version: 0, verbs: ['ASSIGN', 'RESOLVE', 'ACKNOWLEDGE'], assigned: null, acknowledged: null },
  ...extra,
})

const TODAY_ANSWER = {
  asOf: '2026-10-29T09:00:00.000Z',
  today: '2026-10-29',
  counts: {
    total: 1,
    now: 1,
    tiles: [
      { tile: 'ALL', count: 1, complete: true },
      { tile: 'APPROVAL', count: 0, complete: true },
      { tile: 'ALERT', count: 1, complete: true },
    ],
    byKind: [{ kind: 'ORDER_PROMISE', label: 'Orders', count: 1, complete: true }],
  },
  total: 1,
  items: [item('a')],
  nextCursor: 'cursor-2',
  handled: { today: 0 },
  live: { events: ['sales_order.promise_changed'] },
}

describe('Today calls the API through its one client (SCR-029)', () => {
  it('reads the list with the pressed tile, the cursor and the limit, and the flow strip', async () => {
    const today = client(() => json(200, TODAY_ANSWER))
    const answer = await fetchToday(today.api, { kind: 'ORDER_PROMISE', cursor: 'abc' })
    expect(today.sent().url).toBe('/api/home/today?kind=ORDER_PROMISE&cursor=abc&limit=50')
    await fetchToday(today.api, { category: 'APPROVAL' })
    expect(today.sent(1).url).toBe('/api/home/today?category=APPROVAL&limit=50')
    expect(today.sent().headers.get('x-factory-company')).toBe('DEMO')
    expect(answer.items[0]!.key).toBe('a')
    const flow = client(() => json(200, { asOf: TODAY_ANSWER.asOf, today: TODAY_ANSWER.today, lenses: [{ lens: 'ORDERS', label: 'Sales orders', list: '/sales/orders', stages: [], complete: true, live: { events: [] } }] }))
    expect((await fetchFlow(flow.api)).lenses[0]!.lens).toBe('ORDERS')
    expect(flow.sent().url).toBe('/api/home/flow')
  })

  it('a quote approval: the quote as its review shows it; approve and reject with its version, the CSRF token and an idempotency key', async () => {
    const quote = {
      quote: {
        id: 'q1',
        number: 'Q-1',
        status: 'PENDING_APPROVAL',
        version: 7,
        party: { legalName: 'Demo Club' },
        current: { revision: 2, currency: 'EUR', validUntil: '2026-11-28', netAmount: 1000, marginPct: '18.2' },
        approval: {
          marginFloorPct: '25',
          rules: [
            { reason: 'MARGIN_FLOOR', broken: true, message: 'Under the floor.' },
            { reason: 'DISCOUNT_LIMIT', broken: false, message: 'Within the limit.' },
          ],
          requests: [
            { status: 'REJECTED', reasons: ['MARGIN_FLOOR'], requestNote: null, createdAt: '2026-10-20T09:00:00.000Z' },
            { status: 'PENDING', reasons: ['MARGIN_FLOOR'], requestNote: 'Launch', createdAt: '2026-10-28T16:00:00.000Z' },
          ],
        },
      },
    }
    const read = client(() => json(200, quote))
    const review = await fetchQuoteReview(read.api, 'q1')
    expect(review).toMatchObject({ quoteId: 'q1', version: 7, customer: 'Demo Club', netAmount: 1000, marginPct: '18.2', marginFloorPct: '25', decidable: true, request: { note: 'Launch' } })
    expect(review.rules).toEqual([{ reason: 'MARGIN_FLOOR', message: 'Under the floor.' }])
    // Without the grains the API drops the money: the review shows none (never a 0).
    const noMoney = client(() => json(200, { quote: { ...quote.quote, current: { revision: 2, currency: 'EUR', validUntil: null }, approval: { ...quote.quote.approval, marginFloorPct: undefined } } }))
    expect(await fetchQuoteReview(noMoney.api, 'q1')).toMatchObject({ netAmount: null, marginPct: null, marginFloorPct: null })

    const write = client(() => json(200, {}))
    await approveQuote(write.api, review, null)
    expect(write.sent()).toMatchObject({ url: '/api/sales/quotes/q1/approval/approve', method: 'POST', body: { version: 7, note: null } })
    expect(write.sent().headers.get('x-csrf-token')).toBe('csrf-1')
    expect(write.sent().headers.get('idempotency-key')).toBeTruthy()
    await rejectQuote(write.api, review, '  Margin too low  ')
    expect(write.sent(1)).toMatchObject({ url: '/api/sales/quotes/q1/approval/reject', body: { version: 7, reason: 'Margin too low' } })
  })

  it('problems are this app’s words: a moved quote is read again, a refusal says why', () => {
    expect(decisionProblem(new ApiError('conflict', 409, 'conflict', 'x'))).toEqual({ key: 'today.decide.problem.changed', tone: 'warning', reload: true })
    expect(decisionProblem(new ApiError('forbidden', 403, 'forbidden', 'x')).key).toBe('today.decide.problem.forbidden')
    expect(decisionProblem(new ApiError('step_up', 403, 'forbidden', 'x')).key).toBe('today.decide.problem.stepUp')
    expect(readProblem(new ApiError('unavailable', 503, 'unavailable', 'x'))).toBe('today.problem.offline')
    expect(readProblem(new PanelShapeError('x'))).toBe('today.problem.shape')
    expect(readProblem(new Error('x'))).toBe('today.problem.read')
  })
})

describe('the rules of the screen', () => {
  it('groups keep the API’s rank, empty groups are left out', () => {
    const rows = [item('1', { group: 'TODAY' }), item('2', { group: 'NOW' }), item('3', { group: 'LATER' }), item('4', { group: 'NOW' })]
    expect(groupItems(rows).map((entry) => [entry.group, entry.items.map((row) => row.key)])).toEqual([
      ['NOW', ['2', '4']],
      ['TODAY', ['1']],
      ['LATER', ['3']],
    ])
  })

  it('due words, tile counts, fresh rows, the next row after a decision', () => {
    expect(dueWords({ date: '2026-10-27', days: -2, word: 'OVERDUE' })).toEqual({ key: 'today.due.overdue', count: 2, date: '2026-10-27' })
    expect(dueWords({ date: '2026-10-29', days: 0, word: 'TODAY' })?.key).toBe('today.due.today')
    expect(dueWords({ date: '2026-11-01', days: 3, word: 'SOON' })?.key).toBe('today.due.soon')
    expect(dueWords({ date: '2026-11-20', days: 22, word: null })?.key).toBe('today.due.on')
    expect(dueWords(null)).toBeNull()
    expect(tileCount({ count: 200, complete: false })).toEqual({ key: 'today.tiles.atLeast', count: 200 })
    expect(tileCount({ count: 3, complete: true })).toEqual({ key: 'today.tiles.count', count: 3 })
    expect(freshCount([{ key: 'a' }, { key: 'b' }], [{ key: 'c' }, { key: 'a' }, { key: 'd' }])).toBe(2)
    expect(nextAfter(['a', 'b', 'c'], 'b')).toBe('c')
    expect(nextAfter(['a', 'b', 'c'], 'c')).toBe('b')
    expect(nextAfter(['a'], 'a')).toBeNull()
  })

  it('keys: j / k / Enter in the list, a / r in the decide modal — never with a modifier or in a text field', () => {
    const none = { alt: false, ctrl: false, meta: false }
    expect([queueKey('j', none), queueKey('k', none), queueKey('Enter', none), queueKey('ArrowDown', none), queueKey('x', none)]).toEqual(['next', 'previous', 'open', 'next', null])
    expect(queueKey('j', { ...none, meta: true })).toBeNull()
    expect(decideKey('a', { ...none, inField: false })).toBe('approve')
    expect(decideKey('r', { ...none, inField: false })).toBe('reject')
    expect(decideKey('a', { ...none, inField: true })).toBeNull()
    expect(decideKey('r', { ...none, ctrl: true, inField: false })).toBeNull()
  })

  it('a reject needs a reason', () => {
    expect(rejectReasonProblem('')).toBe('today.decide.reject.reasonNeeded')
    expect(rejectReasonProblem(' no ')).toBe('today.decide.reject.reasonShort')
    expect(rejectReasonProblem('x'.repeat(1001))).toBe('today.decide.reject.reasonLong')
    expect(rejectReasonProblem('Margin too low for a first order')).toBeNull()
  })

  it('New ▾ offers the verbs the person may do; a verb whose page is not built is held', () => {
    const verbs = newVerbsFor(new Set(['quotes.manage', 'purchasing.manage', 'orders.view']), new Set(['/sales/quotes']), '/w/DEMO')
    expect(verbs).toEqual([
      { id: 'quote', labelKey: 'today.new.quote', href: '/w/DEMO/sales/quotes?new=1' },
      { id: 'purchaseOrder', labelKey: 'today.new.purchaseOrder', href: null },
    ])
    expect(newVerbsFor(new Set(['home.view']), OFFICE_PAGES, '/w/DEMO')).toEqual([])
  })
})

// Video fix PR-1 (O2): Sales › Orders is the Orders sheet — it reads `life q view withdrawn party new f` only (use-office-sheet.ts). Every door
// made from GET /sales/orders opens it with ITS term for those orders, or no door at all.
describe('O2 — the doors into the Orders sheet carry its own terms (record-links orderSheetTermsOf)', () => {
  it('late → the bar’s Promised · Late; one state → its tab; a filter the sheet has none for → no page', () => {
    expect(orderSheetTermsOf({})).toEqual({})
    expect(orderSheetTermsOf({ late: 'true' })).toEqual({ f: 'promised:late' })
    expect(orderSheetTermsOf({ late: 'true' })?.f).toBe(tileTermOf('', LATE_ASK)) // the Late tile's own term
    expect([orderSheetTermsOf({ status: 'CONFIRMED' }), orderSheetTermsOf({ status: 'IN_PRODUCTION' }), orderSheetTermsOf({ status: 'READY' })]).toEqual([{ life: 'confirmed' }, { life: 'production' }, { life: 'ready' }])
    // FR-11 (R2 #4): the deposit and the shipped stages have the sheet's door terms now (lib/records/fr21-order-sheet-terms.vitest.test.ts).
    expect([orderSheetTermsOf({ deposit: 'OPEN' }), orderSheetTermsOf({ status: 'PARTLY_SHIPPED' }), orderSheetTermsOf({ status: 'SHIPPED' }), orderSheetTermsOf({ status: 'CONFIRMED', deposit: 'OPEN' })]).toEqual([
      { f: 'deposit:open' },
      { f: 'stage:partly' },
      { f: 'stage:shipped' },
      { f: 'stage:deposit' },
    ])
    const none: ReadonlyArray<Readonly<Record<string, string>>> = [{ late: 'false' }, { partyId: 'p1' }, { status: 'IN_PRODUCTION', deposit: 'OPEN' }]
    for (const query of none) expect(orderSheetTermsOf(query), JSON.stringify(query)).toBeNull()
    // Each tab named is one the sheet has, each term one its bar reads.
    for (const tab of ['confirmed', 'production', 'ready']) expect(SHEET_FILTERS).toContain(tab)
  })

  it('Today’s "See all": late orders open the late orders; FR-11: the deposits panel opens the orders with an open deposit', () => {
    const seeAll = (id: string) => {
      const panel = PANELS.find((entry) => entry.id === id)!
      return listAddress(panel.path, panel.query, OFFICE_PAGES)
    }
    expect([seeAll('lateOrders'), seeAll('ordersWaitingDeposit')]).toEqual(['/sales/orders?f=promised%3Alate', '/sales/orders?f=deposit%3Aopen'])
    // Their rows still come from the API's own list (its filters unchanged).
    expect(PANELS.filter((panel) => panel.path === '/sales/orders').map((panel) => [panel.id, panel.query])).toEqual([['lateOrders', { late: 'true' }], ['ordersWaitingDeposit', { deposit: 'OPEN' }]])
  })

  it('the flow strip’s order stages and the Late orders number open what they count, or no door', () => {
    const stages = LENS_RULES.ORDERS.stages.map((stage) => [stage.key, listAddress(LENS_RULES.ORDERS.list, stage.filter, OFFICE_PAGES)])
    expect(stages).toEqual([
      ['WAITING_FOR_DEPOSIT', '/sales/orders?f=stage%3Adeposit'], // FR-11 (R2 #4)
      ['PLANNED', '/sales/orders?life=confirmed'],
      ['IN_PRODUCTION', '/sales/orders?life=production'],
      ['READY', '/sales/orders?life=ready'],
      ['PARTLY_SHIPPED', '/sales/orders?f=stage%3Apartly'], // FR-11
      ['SHIPPED', '/sales/orders?f=stage%3Ashipped'], // FR-11
    ])
    const late = NUMBER_RULES.find((rule) => rule.key === 'orders.late')!
    expect(late.list && listAddress(late.list.api, late.list.query, OFFICE_PAGES)).toBe('/sales/orders?f=promised%3Alate')
  })

  it('every other list keeps the API’s own terms', () => {
    expect(listAddress('/purchasing/orders', { status: 'SENT' }, OFFICE_PAGES)).toBe('/purchasing/orders?status=SENT')
    expect(listAddress('/production/work-orders', null, OFFICE_PAGES)).toBe('/production/work-orders')
  })
})

describe('where a row opens (one detail rule; lib/records/record-links.ts)', () => {
  it('its own page when built, else its panels with what they show; real addresses for ⌘-click', () => {
    expect(recordAddress({ type: 'SalesOrder', id: 'o1', label: 'SO-1', companyId: 'c1' }, OFFICE_PAGES)).toBe('/sales/orders/o1')
    expect(recordAddress({ type: 'Shipment', id: 's1', label: 'SH-1', companyId: 'c1' }, OFFICE_PAGES)).toBe('/warehouse/shipments/s1')
    expect(recordAddress({ type: 'Invoice', id: 'i1', label: 'FT-1', companyId: 'c1' }, OFFICE_PAGES)).toBe('/finance/invoices/i1')
    expect(recordAddress({ type: 'InboundEmail', id: 'm1' }, OFFICE_PAGES)).toBe('/home/mail-to-sort?open=m1')
    expect(recordAddress({ type: 'InboundEmail', id: 'm1' }, new Set())).toBe('/records/InboundEmail/m1')
    expect(OFFICE_PAGES.has('/records/[type]/[id]')).toBe(true)
    expect(listAddress('/email/inbound', {}, OFFICE_PAGES)).toBe('/home/mail-to-sort')
    expect(listAddress('/sales/orders', { late: 'true' }, OFFICE_PAGES)).toBe('/sales/orders?f=promised%3Alate') // video fix PR-1 (O2): the sheet's own term
    expect(listAddress('/purchasing/orders', { status: 'SENT' }, OFFICE_PAGES)).toBe('/purchasing/orders?status=SENT')
    expect(listAddress(null, null, OFFICE_PAGES)).toBeNull()
    expect(recordAddress({ type: 'Quote', id: 'q1', label: 'Q-1', companyId: 'c1' }, OFFICE_PAGES)).toBe('/sales/quotes/q1')
    expect(listAddress('/sales/quotes', { status: 'PENDING_APPROVAL' }, OFFICE_PAGES)).toBe('/sales/quotes?status=PENDING_APPROVAL')
    expect(listAddress('/sales/quote-approvals', { view: 'waiting' }, OFFICE_PAGES)).toBe('/home/approvals?view=waiting')
    expect(newVerbsFor(new Set(['quotes.manage']), OFFICE_PAGES, '/w/DEMO')).toEqual([{ id: 'quote', labelKey: 'today.new.quote', href: '/w/DEMO/sales/quotes?new=1' }])
  })

  it('a mail row opens Mail to sort’s review; a quote approval is decided here; other rows open their record', () => {
    // The designer's wall: what waits opens the order at its conversation (its card), a sent order too.
    const waits = (type: string) => queueItem(item('w', { kind: 'DESIGNER_WAITS', category: 'APPROVAL', record: { type, id: 'o 1', label: 'SO-1' } }), '/w/DEMO')
    expect(waits('SalesOrder')).toMatchObject({ href: '/w/DEMO/sales/orders/o%201?thread=open', reviewHref: null })
    expect(waits('PortalOrderRequest').href).toBe('/w/DEMO/sales/orders/new?draft=o%201&thread=open')
    // A worker's question opens the order at Asks & changes, where its row stands.
    expect(queueItem(item('f', { kind: 'FLOOR_ASK', category: 'APPROVAL', record: { type: 'SalesOrder', id: 'o 1', label: 'SO-1' } }), '/w/DEMO')).toMatchObject({ href: '/w/DEMO/sales/orders/o%201?tab=changes', reviewHref: null })
    const mail = queueItem(item('m', { kind: 'MAIL_TO_SORT', decide: 'REVIEW', record: { type: 'InboundEmail', id: 'm1', label: 'Hello' } }), '/w/DEMO')
    expect(mail).toMatchObject({ href: '/w/DEMO/home/mail-to-sort?open=m1', reviewHref: '/w/DEMO/home/mail-to-sort?open=m1' })
    const quote = queueItem(item('q', { kind: 'QUOTE_APPROVAL', decide: 'REVIEW', record: { type: 'Quote', id: 'q1', label: 'Q-1' } }), '/w/DEMO')
    expect(quote).toMatchObject({ href: '/w/DEMO/sales/quotes/q1', reviewHref: null })
    const proposal = queueItem(item('p', { kind: 'PO_PROPOSAL', decide: 'REVIEW', siteId: 's1', record: { type: 'PurchaseOrder', id: 'po1', label: 'PO-1' } }), '/w/DEMO')
    // What a supplier answered to our order is read and decided on that tab of the order.
    expect(proposal).toMatchObject({ href: '/w/DEMO/purchasing/orders/po1?tab=answer', reviewHref: '/w/DEMO/purchasing/orders/po1?tab=answer' })
    // A note that names me opens at its message, in the chat of its record; an old row that does not say where opens the record.
    const mention = { kind: 'MENTION', record: { type: 'SalesOrder', id: 'so1', label: 'SO-1' } } as const
    expect(queueItem(item('m', { ...mention, anchor: 'message:m1' }), '/w/DEMO').href).toBe('/w/DEMO/sales/orders/so1?message=m1')
    expect(queueItem(item('m', mention), '/w/DEMO').href).toBe('/w/DEMO/sales/orders/so1')
  })
})

describe('My lists: existing list routes only, five rows, a sixth says there are more', () => {
  const BODIES: Record<string, unknown> = {
    quotesToApprove: { quotes: [{ id: 'q1', number: 'Q-1', companyId: 'c1', partyName: 'Club', validUntil: '2026-11-28' }] },
    lateOrders: { orders: [{ id: 'o1', number: 'SO-1', companyId: 'c1', partyName: 'Shop', promiseDate: '2026-10-27', daysLate: 2, deposit: { state: 'PAID', dueDate: null } }] },
    ordersWaitingDeposit: { orders: [{ id: 'o2', number: 'SO-2', companyId: 'c1', partyName: 'Shop', promiseDate: null, daysLate: null, deposit: { state: 'OPEN', dueDate: '2026-11-02' } }] },
    draftWorkOrders: { workOrders: [{ id: 'w1', number: 'WO-1', companyId: 'c1', siteId: 's1', styleCode: 'JKT', dueDate: '2026-10-30', daysLate: 0 }] },
    lateWorkOrders: { workOrders: [{ id: 'w2', number: 'WO-2', companyId: 'c1', siteId: 's1', styleCode: 'JKT', dueDate: '2026-10-20', daysLate: 9 }] },
    scanCorrections: { requests: [{ id: 'r1', companyId: 'c1', siteId: 's1', serverTime: '2026-10-28T09:00:00.000Z', bundleCode: 'BN-1', workOrder: { number: 'WO-1' }, operation: { name: 'Sewing' } }] },
    posAwaitingSupplier: { orders: [{ id: 'p1', number: 'PO-1', companyId: 'c1', siteId: 's1', supplierName: 'Tannery', sentAt: '2026-10-26T09:00:00.000Z', requestedDate: null }] },
    supplierChanges: { orders: [{ id: 'p2', number: 'PO-2', companyId: 'c1', siteId: 's1', supplierName: 'Tannery', sentAt: null, requestedDate: '2026-11-05' }] },
    sdiRefused: { invoices: [{ id: 'i1', number: 'FT-1', companyId: 'c1', partyName: 'Shop', issueDate: '2026-10-27' }] },
    registerOpen: { entries: [{ id: 'e1', companyId: 'c1', reference: 'REG-1', reportedAt: '2026-10-21T09:00:00.000Z', style: { code: 'JKT' } }] },
    certificatesExpiring: { certificates: [{ id: 'c1', companyId: null, number: 'CE-1', standard: 'EN 17092-3', validTo: '2026-12-31', daysToExpiry: 63 }] },
    mailToSort: { mails: [{ id: 'm1', companyId: 'c1', subject: null, from: { address: 'a@example.com', name: null }, receivedAt: '2026-10-28T09:00:00.000Z', status: 'HELD' }] },
  }

  it('every panel reads its list’s answer into rows that open their record; a wrong shape is an error, never "nothing"', () => {
    for (const panel of PANELS) {
      const rows = panel.rows(BODIES[panel.id])
      expect(rows, panel.id).toHaveLength(1)
      expect(panelRow(rows[0]!, '/w/DEMO').href.startsWith('/w/DEMO/'), panel.id).toBe(true)
      expect(() => panel.rows({ nothing: [] }), panel.id).toThrow(PanelShapeError)
    }
    expect(panelRow(PANELS.find((panel) => panel.id === 'mailToSort')!.rows(BODIES.mailToSort)[0]!, '/w/DEMO').href).toBe('/w/DEMO/home/mail-to-sort?open=m1')
  })

  it('asks six rows of its list with its filter; shows five and says there are more', async () => {
    const late = PANELS.find((panel) => panel.id === 'lateOrders')!
    const orders = Array.from({ length: 6 }, (_, n) => ({ id: `o${n}`, number: `SO-${n}`, companyId: 'c1', partyName: 'Shop', promiseDate: null, daysLate: 1, deposit: { state: 'PAID', dueDate: null } }))
    const api = client(() => json(200, { orders }))
    const page = await fetchPanel(api.api, late)
    expect(api.sent().url).toBe('/api/sales/orders?late=true&limit=6')
    expect(page.rows).toHaveLength(5)
    expect(page.more).toBe(true)
    expect(panelPage([1, 2])).toEqual({ rows: [1, 2], more: false })
  })

  it('a panel shows with its route’s permission and its lens; mail shows with any lens', () => {
    const sales = new Set(['orders.view', 'orders.manage', 'email.triage', 'quotes.view'])
    // Who only sees orders does not hear that one waits for its deposit: no such panel, and the late orders still show (the API sends no deposit).
    expect(panelsFor(new Set(['orders.view']), 'ORDERS').map((panel) => panel.id)).toEqual(['lateOrders'])
    const late = PANELS.find((panel) => panel.id === 'lateOrders')!
    expect(late.rows({ orders: [{ id: 'o-1', number: 'SO-1', companyId: 'c-1', partyName: 'Made-up Brand', promiseDate: '2026-11-20', daysLate: 3, deposit: null }] })).toHaveLength(1)
    expect(panelsFor(sales, 'ORDERS').map((panel) => panel.id)).toEqual(['lateOrders', 'ordersWaitingDeposit', 'mailToSort'])
    expect(panelsFor(sales, 'WORK_ORDERS').map((panel) => panel.id)).toEqual(['mailToSort'])
    expect(panelsFor(new Set(['home.view']), 'ORDERS')).toEqual([])
  })
})

describe('navigation, pages, words and the design fixtures', () => {
  it('Today is Home’s first page for whoever holds home.view, and its pages are built', () => {
    const home = officeNavFor((permission) => permission === 'home.view' || permission === 'email.triage', OFFICE_NAV).areas.find((area) => area.id === 'home')!
    // W2a (B-W2a-40): My tasks and Notifications join Home in the tree's order.
    // B-W2b-307: Approvals is every request's inbox, so whoever reaches Home has it (home.view).
    expect(home.sections![0]!.items.map((row) => row.href)).toEqual(['/home/today', '/home/approvals', '/home/tasks', '/home/notifications', '/home/mail-to-sort'])
    expect(['/home/today', '/home/today/print'].every((page) => OFFICE_PAGES.has(page))).toBe(true)
  })

  it('every message key the screen uses is in both languages', () => {
    const dir = dirname(fileURLToPath(import.meta.url))
    const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [join(folder, entry.name)] : []))
    const used = new Set<string>()
    for (const file of files(dir)) for (const match of readFileSync(file, 'utf8').matchAll(/'(today\.[a-zA-Z.]+[a-zA-Z])'/g)) used.add(match[1]!)
    // Keys built from codes: every kind, severity, group, lens and stage the API names.
    const KINDS = ['ORDER_PROMISE', 'WORK_ORDER_HELD', 'LOT_HOLD', 'INVOICE_SDI', 'QUOTE_APPROVAL', 'PO_PROPOSAL', 'PO_NOT_CONFIRMED', 'SCAN_CORRECTION', 'SCAN_REFUSAL', 'INVOICE_TO_ISSUE', 'REGISTER_DUTY', 'PRIVACY_DUTY', 'STYLE_COMPLIANCE', 'MAIL_TO_SORT', 'NCR_DECISION', 'PORTAL_ORDER_REQUEST', 'ORDER_CHANGE_REQUEST']
    for (const kind of KINDS) used.add(`today.kind.${kind}`)
    // B-W2b-F13b: the delivery addresses customers added, to check.
    used.add('today.kind.DELIVERY_ADDRESS')
    // B-W2b-307: change orders, SMV changes, inspection plan versions and the approval engine's requests waiting for my yes.
    for (const kind of ['CHANGE_ORDER', 'SMV_CHANGE', 'PLAN_VERSION', 'APPROVAL_TASK']) used.add(`today.kind.${kind}`)
    // B-W2b-385: inquiries waiting for us over a working day.
    used.add('today.kind.INQUIRY_WAITING')
    // A return a customer asked for, until our yes or no.
    used.add('today.kind.RETURN_REQUEST')
    used.add('today.kind.DESIGNER_WAITS')
    used.add('today.kind.FLOOR_ASK')
    used.add('today.kind.MACHINE_BROKEN')
    for (const kind of ['ACCIDENT_REPORTED', 'INAIL_DEADLINE', 'HURT_REPORT']) used.add(`today.kind.${kind}`)
    used.add('today.kind.LEFT_SIGN_IN_OPEN')
    used.add('today.kind.OWNER_UNREACHED')
    used.add('today.kind.PAPER_MISSING')
    used.add('today.kind.SUPPLIER_INVOICE_YES')
    used.add('today.kind.CUSTOMER_LATE')
    used.add('today.kind.SUPPLIER_INVOICES')
    used.add('today.kind.SELF_INVOICE_DUE')
    // B-W2b-386: shipments at risk of missing their promise.
    used.add('today.kind.SHIPMENT_AT_RISK')
    for (const severity of ['HIGH', 'MEDIUM', 'LOW']) used.add(`today.severity.${severity}`)
    for (const group of ['NOW', 'TODAY', 'THIS_WEEK', 'LATER']) used.add(`today.group.${group}`)
    for (const panel of PANELS) {
      used.add(`today.panels.${panel.id}.title`)
      used.add(`today.panels.${panel.id}.empty`)
    }
    for (const status of ['TRIAGE', 'HELD', 'FAILED']) used.add(`today.panels.word.mail.${status}`)
    for (const [lens, stages] of Object.entries({
      ORDERS: ['WAITING_FOR_DEPOSIT', 'PLANNED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED'],
      WORK_ORDERS: ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'COMPLETED'],
      PURCHASE_ORDERS: ['DRAFT', 'SENT', 'CHANGES_PROPOSED', 'CONFIRMED', 'PARTLY_RECEIVED', 'RECEIVED'],
      INVOICES: ['DRAFT', 'TO_SEND', 'AT_SDI', 'DELIVERED', 'PAID'],
      LOTS: ['QUARANTINE', 'BLOCKED', 'RELEASED', 'REJECTED'],
    })) {
      used.add(`today.flow.lens.${lens}`)
      for (const stage of stages) used.add(`today.flow.stage.${lens}.${stage}`)
    }
    for (const locale of ['en', 'it'] as const) {
      const home = CATALOGUE[locale].home!
      const missing = [...used].filter((key) => home[key] === undefined && home[`${key}_other`] === undefined && !Object.keys(home).some((known) => known.startsWith(`${key}.`)))
      expect(missing, locale).toEqual([])
    }
  })

  it('the design fixtures: the role switch and every state, made-up data only', () => {
    const ids = designScreen.cases.map((entry) => entry.id)
    for (const wanted of ['owner', 'owner-decide', 'owner-tile', 'owner-alerts', 'sales', 'buyer', 'inspector', 'finance', 'empty', 'loading', 'error', 'no-permission']) expect(ids).toContain(wanted)
    // Always the design's three tiles (W1 cases); the W2a cases (B-W2a-40) the six of W2A_TILES, in that order.
    for (const entry of designScreen.cases) {
      if (entry.model.queue.status === 'ready') expect(entry.model.queue.data.tiles.map((tile) => tile.tile), entry.id).toEqual(entry.id.startsWith('w2a-') || entry.id.startsWith('numbers-') ? ['ALL', 'APPROVAL', 'DUE_TODAY', 'OVERDUE', 'MENTION', 'ALERT'] : ['ALL', 'APPROVAL', 'ALERT'])
    }
    const text = JSON.stringify(designScreen.cases)
    expect(text).not.toMatch(/@(?!example\.)[a-z0-9-]+\.(com|it|net)/i)
  })
})

describe('every design case draws in both languages with no key left on screen', () => {
  const render = (screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]) => {
    const View = screen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
  }
  for (const screen of [designScreen, printScreen] as DesignScreen<unknown>[]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(200)
          expect(html.match(/today\.[a-zA-Z]+\.[a-zA-Z.]+/)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }

  it('money only as the API sent it: the inspector case shows no amount, the sales case no purchase value', () => {
    const html = (id: string) => render(designScreen as DesignScreen<unknown>, designScreen.cases.find((entry) => entry.id === id)!.model, 'en')
    expect(html('inspector')).not.toMatch(/EUR|€/)
    expect(html('sales')).not.toContain('Purchase value')
  })
})

describe('the rows in the person’s language: the API’s phrases drawn with today.w.* (it, en)', () => {
  const en = createTranslator('en', CATALOGUE.en.home!)
  const it_ = createTranslator('it', CATALOGUE.it.home!)
  const ref = (value: { key: string; params: Readonly<Record<string, string | number | readonly string[]>> }) => ({ key: value.key, params: value.params })

  it('every phrase the domain can send has its words in both languages; the English is the domain’s own', () => {
    for (const [key, template] of Object.entries(EN_TEMPLATES)) {
      expect(CATALOGUE.en.home![`today.w.${key}`], key).toBe(template)
      expect(CATALOGUE.it.home![`today.w.${key}`], key).toBeTruthy()
    }
    for (const [param, codes] of Object.entries(CODE_WORDS)) {
      for (const [code, words] of Object.entries(codes)) {
        expect(CATALOGUE.en.home![`today.w.code.${param}.${code}`], `${param}.${code}`).toBe(words)
        expect(CATALOGUE.it.home![`today.w.code.${param}.${code}`], `${param}.${code}`).toBeTruthy()
      }
    }
  })

  it('English drawn by the web is the API’s English; Italian is Italian, dates and codes and lists included', () => {
    const late = orderPromiseWords({ number: 'SO-1', customer: 'Officina Demo', state: 'LATE', days: 2, promiseDate: '2026-10-27', toShip: 1 })
    expect(phraseText(ref(late.sentence), en, 'en')).toBe('Order SO-1 for Officina Demo is 2 days late: it was promised for 27/10/2026.')
    expect(phraseText(ref(late.sentence), it_, 'it')).toBe("L'ordine SO-1 per Officina Demo è in ritardo di 2 giorni: era promesso per il 27/10/2026.")
    expect(phraseText(ref(late.blocks!), it_, 'it')).toBe('Officina Demo aspetta 1 pezzo.')
    const held = workOrderHeldWords({ number: 'WO-1', style: 'JKT', checks: ['CELLS', 'MATERIAL'], orders: ['SO-1', 'SO-2', 'SO-3', 'SO-4', 'SO-5', 'SO-6', 'SO-7'] })
    expect(phraseText(ref(held.sentence), en, 'en')).toBe(held.sentence.text)
    expect(phraseText(ref(held.sentence), it_, 'it')).toBe("L'ordine di lavoro WO-1 (JKT) non può essere rilasciato: 2 controlli aperti (celle, materiale).")
    expect(phraseText(ref(held.blocks!), it_, 'it')).toBe('La produzione di SO-1, SO-2, SO-3, SO-4, SO-5 e altri 2 lo aspetta.')
    const ddts = invoiceToIssueWords({ customer: 'Shop', month: '2026-10', ddts: ['144/2026'], docType: 'TD24', dueBy: '2026-11-15', daysLeft: 17 })
    expect(phraseText(ref(ddts.sentence), it_, 'it')).toBe('Shop: 1 DDT di ottobre 2026 non ancora fatturato (144/2026).')
    expect(phraseText(ref(registerDutyWords({ reference: 'REG-1', kind: 'COMPLAINT', style: 'JKT', duties: ['AUTHORITY'] }).sentence), it_, 'it')).toBe("Registro DPI, reclamo REG-1 (JKT): l'autorità da notificare.")
    expect(phraseText(ref(mailToSortWords({ sender: 'Anna', subject: null, state: 'HELD', heldReason: 'SPAM' }).sentence), it_, 'it')).toBe('La posta da Anna è trattenuta: sembra spam.')
    expect(phraseText(ref(phrase('why.QUOTE_APPROVAL.quotes_approve')), it_, 'it')).toBe("Approvi le offerte di questo cliente, e l'ha chiesto qualcun altro.")
  })

  it('the figure beside the sentence only when the API named it (the reader holds its grain), in the reader’s format', () => {
    const quote = { words: { sentence: { key: 'QUOTE_APPROVAL.PENDING', params: { number: 'Q-1', customer: 'Club', reasons: ['MARGIN_FLOOR'] } } }, figures: { currency: 'EUR', netAmount: 624000, marginPct: '18.25' } }
    expect(sentenceText({ ...quote, sentenceFigure: 'marginPct' }, it_, 'it')).toBe("L'offerta Q-1 per Club aspetta un'approvazione: margine sotto il minimo (margine 18,3 %).")
    expect(sentenceText({ ...quote, sentenceFigure: null }, en, 'en')).toBe('Quote Q-1 for Club waits for an approval: margin under the floor.')
    const po = { words: { sentence: { key: 'PO_NOT_CONFIRMED.DAYS', params: { number: 'PO-1', supplier: 'Tannery', count: 3 } } }, figures: { currency: 'EUR', purchaseAmount: 482000 } }
    expect(sentenceText({ ...po, sentenceFigure: 'purchaseAmount' }, en, 'en')).toBe(sums('Purchase order PO-1 to Tannery is not confirmed 3 days after it was sent (€ 4,820).'))
    // The API names no figure without the grain, and sends no figures: nothing is drawn.
    expect(sentenceText({ ...po, sentenceFigure: null, figures: null }, it_, 'it')).toBe("L'ordine d'acquisto PO-1 a Tannery non è confermato 3 giorni dopo l'invio.")
  })

  it('the Italian design cases show no English sentence', () => {
    const html = renderToString(
      createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((entry) => entry.id === 'owner')!.model })),
    )
    expect(html).toContain('è in ritardo di 2 giorni')
    expect(html).not.toMatch(/is 2 days late|waits in quarantine|You manage this customer/)
  })
})

describe('the keys live in ONE info icon in the list footer (Owner rule 2026-10-29: no key hints above a list)', () => {
  it('Today’s own keys: j / k, Enter, e for an alert, and a / r for a quote approval’s review — no grid keys', () => {
    const en = createTranslator('en', CATALOGUE.en.home!)
    expect(todayKeys(en)).toEqual([
      { keys: ['j', 'k'], does: 'keys.rows' },
      { keys: ['↵'], does: 'keys.open' },
      { keys: ['e'], does: 'Acknowledge the alert (in the list or its review)' },
      { keys: ['a'], does: 'Approve the quote (in its review)' },
      { keys: ['r'], does: 'Reject the quote, with a reason (in its review)' },
    ])
  })

  it('the queue draws no key hint in its header, and its footer holds the keys icon', () => {
    const html = renderToString(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((entry) => entry.id === 'owner')!.model })),
    )
    const head = html.slice(html.indexOf('id="fw-today-needs"'), html.indexOf('fw-today-group'))
    expect(head).not.toMatch(/<kbd/i)
    expect(html).toContain('fw-today-queue-foot')
    expect(html.slice(html.indexOf('fw-today-queue-foot'))).toContain('Keyboard keys of this list')
  })
})

// ---- B-TH-239 (threads plan TH-3; O-HOME-TODAY.incoming-F01 / F03, O-HOME-TODAY.changed-F01): Today and the bell around Incoming ----
describe('B-TH-239: Today counts with Incoming’s own read, opens catalogue orders in Incoming, and says "3 new messages"', () => {
  const INCOMING_ANSWER = {
    rows: [],
    counts: { NEW: 5, WAITING_US: 3, WAITING_CUSTOMER: 2, QUOTED_THIS_WEEK: 4, MINE: 1, OPEN: 9, QUOTED: 7, ORDERED: 2, DECLINED: 1, NOT_AN_ORDER: 0, LOST: 0, ALL: 21, CUSTOMER_REPLIES: 6 },
    kinds: { REQUEST: 3, CATALOGUE_ORDER: 2, CHANGE_REQUEST: 0 },
    next: null,
    complete: true,
  }

  it('reads GET /sales/incoming — the route and tile Sales › Incoming reads — with no filter, one row, against the API’s contract', async () => {
    const today = client(() => json(200, INCOMING_ANSWER))
    const answer = await fetchIncomingCounts(today.api)
    expect(today.sent().url).toBe('/api/sales/incoming?tile=NEW&limit=1')
    expect(today.sent().method).toBe('GET')
    expect(answer.counts.NEW).toBe(5)
    // A shape the contract does not know is a contract error, never a half-read count.
    await expect(fetchIncomingCounts(client(() => json(200, { counts: { NEW: 'five' } })).api)).rejects.toThrow()
  })

  it('each line is the number Incoming’s tile shows for the same read, and opens Incoming at that tile', () => {
    const lines = incomingLinesOf(INCOMING_ANSWER, '/w/DEMO')
    expect(lines.map((line) => [line.id, line.count, line.href])).toEqual([
      ['NEW', INCOMING_ANSWER.counts.NEW, '/w/DEMO/sales/incoming?tile=NEW'],
      ['CATALOGUE_ORDERS', INCOMING_ANSWER.kinds.CATALOGUE_ORDER, '/w/DEMO/sales/incoming?tile=NEW&kind=CATALOGUE_ORDER'],
      ['WAITING_US', INCOMING_ANSWER.counts.WAITING_US, '/w/DEMO/sales/incoming?tile=WAITING_US'],
      ['CUSTOMER_REPLIES', INCOMING_ANSWER.counts.CUSTOMER_REPLIES, '/w/DEMO/sales/incoming?tile=CUSTOMER_REPLIES'],
    ])
    expect(lines.map(countText)).toEqual(['5', '2', '3', '6'])
  })

  it('wall: a kind the reader may not see is not drawn (never a 0); an unknown count is "—"; a partial wait "1000+"', () => {
    const sales = incomingLinesOf({ counts: { NEW: 3, WAITING_US: null }, kinds: { REQUEST: 3, CATALOGUE_ORDER: null, CHANGE_REQUEST: null }, complete: false }, '')
    expect(sales.map((line) => line.id)).toEqual(['NEW', 'WAITING_US'])
    expect(countText(sales[1]!)).toBe('—')
    const unknown = incomingLinesOf({ counts: {}, kinds: { REQUEST: null, CATALOGUE_ORDER: 0, CHANGE_REQUEST: 0 }, complete: false }, '')
    expect(countText(unknown[0]!)).toBe('—')
    expect(countText({ count: 1000, partial: true })).toBe('1000+')
    expect(countText({ count: 0, partial: false })).toBe('0')
  })

  it('only a reader of requests sees the section, once Incoming is built; requests, catalogue orders, change requests and messages read it again', () => {
    expect(mayReadIncoming(new Set(['home.view', 'sales.inquiries.view']), OFFICE_PAGES)).toBe(true)
    expect(mayReadIncoming(new Set(['home.view', 'orders.view']), OFFICE_PAGES)).toBe(false)
    expect(mayReadIncoming(new Set(['sales.inquiries.view']), new Set(['/home/today']))).toBe(false)
    for (const type of ['inquiry.received', 'inquiry.changed', 'portal_order_request.sent', 'order_change_request.asked']) expect(incomingWants({ type }), type).toBe(true)
    for (const type of ['sales_order.promise_changed', 'notification.created', 'thread.message_posted']) expect(incomingWants({ type }), type).toBe(false)
    // A message, only where a customer can wait for us: the factory writes all day.
    const wants = (recordType: string) => incomingWants({ type: 'thread.message_posted', fields: { recordType } })
    expect([['SalesOrder', 'Quote', 'Party', 'ChatGroup', 'PortalOrderRequest'].map(wants), ['WorkOrder', 'FloorRoom', 'TeamRoom', 'PurchaseOrder'].map(wants)]).toEqual([[true, true, true, true, true], [false, false, false, false]])
  })

  it('a catalogue order to decide opens Sales › Incoming with the order beside the list (it opened only its record panels before)', () => {
    const order = queueItem(item('o', { kind: 'PORTAL_ORDER_REQUEST', category: 'APPROVAL', record: { type: 'PortalOrderRequest', id: 'por 1', label: 'POR-1' } }), '/w/DEMO')
    expect(order.href).toBe('/w/DEMO/sales/incoming?tile=ALL&kind=CATALOGUE_ORDER&catalogue=por+1')
    expect(order.reviewHref).toBeNull()
    expect(catalogueOrderHref('/w/DEMO', 'x')).toBe('/w/DEMO/sales/incoming?tile=ALL&kind=CATALOGUE_ORDER&catalogue=x')
    // Without Incoming built it keeps the record rule (never a link to a page that does not exist).
    expect(queueItem(item('o', { kind: 'PORTAL_ORDER_REQUEST', record: { type: 'PortalOrderRequest', id: 'p1', label: 'POR-1' } }), '/w/DEMO', new Set(['/records/[type]/[id]'])).href).toBe('/w/DEMO/records/PortalOrderRequest/p1?label=POR-1&company=c1')
    // Any other row as before.
    expect(queueItem(item('l'), '/w/DEMO').href).toBe('/w/DEMO/sales/orders/id-l')
  })

  it('Changed since you looked: "3 new messages" opens the first unread one; a failed or empty count changes nothing (never a made-up number)', () => {
    const line = (type: string, recordId: string, view = false): FollowingRow => ({
      key: `${type}:${recordId}`,
      record: { type, id: recordId, label: `${type}-1` },
      companyId: 'c1',
      anchor: null,
      view,
      listKey: view ? 'sales.orders' : null,
      messageKey: 'notifications.following.mail_in',
      params: {},
      sentence: 'English',
      actor: null,
      people: {},
      at: '2026-11-17T09:00:00.000Z',
      count: 1,
      ids: ['n1'],
      href: `/w/DEMO/records/${type}/${recordId}`,
    })
    const rows = [line('SalesOrder', 'o1'), line('Inquiry', 'r1'), line('SavedView', 'v1', true), line('Quote', 'q1')]
    expect(unreadRowsOf(rows)).toEqual([
      { recordType: 'SalesOrder', id: 'o1' },
      { recordType: 'Inquiry', id: 'r1' },
      { recordType: 'Quote', id: 'q1' },
    ])
    const counted = withUnread(rows, { o1: { newCount: 3, lastAt: '2026-11-17T09:00:00.000Z' }, r1: { newCount: 1, lastAt: null }, q1: { newCount: 0, lastAt: null }, v1: { newCount: 9, lastAt: null } }, '/w/DEMO', OFFICE_PAGES)
    expect(counted.map((row) => [row.record.id, row.newMessages ?? 0, row.href])).toEqual([
      ['o1', 3, '/w/DEMO/sales/orders/o1?thread=new'],
      ['r1', 1, '/w/DEMO/sales/incoming?open=r1'],
      ['v1', 0, rows[2]!.href],
      ['q1', 0, rows[3]!.href],
    ])
    expect(firstUnreadHref({ record: { type: 'Shipment', id: 's1', label: 'SH-1' }, companyId: 'c1' }, '/w/DEMO', new Set())).toBe('/w/DEMO/records/Shipment/s1?label=SH-1&company=c1&thread=new')
    expect(withUnread(rows, {}, '/w/DEMO', OFFICE_PAGES)).toEqual(rows)
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['home-mywork']!
      for (const key of ['following.newMessages_one', 'following.newMessages_other', 'following.newMessagesHint']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
    expect(createTranslator('en', CATALOGUE.en['home-mywork']!)('following.newMessages', { record: 'SO-1', count: 3 })).toBe('SO-1: 3 new messages')
  })

  it('the design cases: the Incoming section after "Needs me now", the catalogue order opening Incoming, every state in both languages', () => {
    const ids = designScreen.cases.map((entry) => entry.id)
    for (const wanted of ['th3-239-incoming', 'th3-239-catalogue-open', 'th3-239-incoming-sales', 'th3-239-incoming-unknown', 'th3-239-incoming-offline', 'th3-239-incoming-loading', 'th3-239-incoming-error']) expect(ids).toContain(wanted)
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((entry) => entry.id === 'th3-239-incoming')!.model })))
    expect(html).toContain('New incoming requests')
    expect(html).toContain('Portal orders to decide') // B-CP-077: Incoming's word
    expect(html).toContain('/w/DEMO/sales/incoming?tile=NEW')
    expect(html.indexOf('id="fw-today-needs"')).toBeLessThan(html.indexOf('id="fw-today-incoming"'))
    const sales = renderToString(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((entry) => entry.id === 'th3-239-incoming-sales')!.model })))
    expect(sales).toContain('Nuove richieste in arrivo')
    expect(sales).not.toContain('Ordini dal portale da decidere') // B-CP-077
    // Without the section in the model (not a reader of requests) nothing of it is drawn.
    const owner = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(designScreen.view as ComponentType<{ model: unknown }>, { model: designScreen.cases.find((entry) => entry.id === 'owner')!.model })))
    expect(owner).not.toContain('fw-today-incoming')
  })
})
// ---- end B-TH-239

describe('when Today reads itself again', () => {
  it('after half a second; for a scan of the floor once a minute, and a scan never puts off another read', () => {
    const now = 1_000_000
    expect(nextReadAt('return.received', now, now - 1000, null)).toBe(now + 500)
    // Several of one change: the last one counts.
    expect(nextReadAt('return.received', now + 100, now - 1000, now + 500)).toBe(now + 600)
    expect(nextReadAt(null, now, now, now + 40_000)).toBe(now + 500)
    // A scan: a minute after the last read, or soon when that is long ago; the next scans of that minute wait for the same read.
    expect(nextReadAt('production.scan_recorded', now, now - 10_000, null)).toBe(now + 50_000)
    expect(nextReadAt('production.scan_recorded', now + 5000, now - 10_000, now + 50_000)).toBe(now + 50_000)
    expect(nextReadAt('production.scan_recorded', now, now - 90_000, null)).toBe(now + 500)
    expect(nextReadAt('production.scan_recorded', now, now - 10_000, now + 300)).toBe(now + 300)
  })
})
