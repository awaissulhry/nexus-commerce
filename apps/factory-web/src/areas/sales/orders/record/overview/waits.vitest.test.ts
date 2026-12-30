import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor, placeholdersOf } from '../../../../../lib/i18n/messages'
import { order as demoOrder } from '../../_demo/fixtures'
import { changesBadgeOf, changesDotOf, changesMineOf, orderWaitingOf, rowWordsOf, waitingCardOf, waitingOf, type WaitingRow } from './model'
import { askWaitLinesOf, DEFAULT_WAIT_MAY, pWaitsOf, sizesLaterOf, waitingLinesOf, type WaitFacts, type WaitMay } from './waits'
import { CONFIRMED_READ, HEADLINE, PRODUCTION_READ } from './fixtures'
import { countsOf, waitingItemOf } from '../changes/waiting'
import { filesAnswerOfDesign } from '../files-answer'
import type { DepositRequest } from '../../api'

/**
 * owr-s2-f3 (F3a; plan-S2-f3.md; P = prototype rec.js:498-532 waitingOf / waitingGroups, files.js:25-31) — "What waits" on an office
 * order: each of P's rows from its ONE fact (none when the fact is absent or not read), in P's order and P's three groups, "your turn"
 * when the row's door is the reader's, and ONE number on the card, the Changes badge, Open points and Changes › Waiting.
 * Made-up names only.
 */

const ALL: WaitMay = { production: true, money: true, shipments: true, holdWork: true, sendDesign: true, answerFloor: true, recordPayment: true, manage: true, print: true, printAgain: true, ship: true }
const NOBODY: WaitMay = { ...DEFAULT_WAIT_MAY, production: false, money: false, shipments: false }
const kinds = (rows: readonly WaitingRow[]) => rows.map((row) => row.kind)
const keyOf = (row: WaitingRow) => (row.words.kind === 'phrase' ? row.words.phrase.key : null)

const FLOOR_ASK = { callId: 'call-1', typeCode: 'ASK_LOGO', to: 'DESIGNER', since: '2026-12-01T09:00:00Z', basketCode: 'B-0405' }
const LEADER_ASK = { callId: 'call-2', typeCode: 'ASK_OTHER', to: 'TEAM_LEADER', since: '2026-12-01T10:00:00Z', basketCode: null }
const FILE_ARRIVED = { id: 'fa-1', status: 'ARRIVED' as const, words: 'The logo in vector', who: { label: 'Dina Esempio' }, askedAt: '2026-11-28T09:00:00Z', forMe: false, may: { answer: false, decide: true } }
const FILE_OPEN = { id: 'fa-2', status: 'OPEN' as const, words: 'The size chart', who: { label: 'Sales' }, askedAt: '2026-11-29T09:00:00Z', forMe: true, may: { answer: true, decide: false } }
const FILE_PRICED = { ...FILE_OPEN, id: 'fa-3', words: null }
const SIZE_LATER = { id: 'l-2', kind: 'SIZE_GRID', sizes: [{ size: null }], closedShort: null }
const SIZED = { id: 'l-1', kind: 'SIZE_GRID', sizes: [{ size: '50' }, { size: '52' }], closedShort: null }

/** Every fact present: one row of each kind P draws. */
const FULL: WaitFacts = {
  life: 'IN_PRODUCTION',
  status: 'IN_PRODUCTION',
  printedAt: '2026-11-20T09:00:00Z',
  readyNow: 0,
  lines: [SIZED, SIZE_LATER],
  shipments: [],
  hold: { held: true, why: 'Leather is late', since: '2026-11-30' },
  design: { state: 'CHANGE', reads: true },
  floorAsks: [FLOOR_ASK, LEADER_ASK],
  fileAsks: [FILE_ARRIVED, FILE_OPEN, FILE_PRICED],
  fromCustomer: [
    { id: 'cf-1', what: 'The invoice copy', state: 'OPEN', askedAt: '2026-11-27T09:00:00Z' },
    { id: 'cf-2', what: 'The proof', state: 'ARRIVED', askedAt: '2026-11-26T09:00:00Z' },
  ],
  notices: [
    { id: 'n-1', state: 'OPEN', at: '2026-12-02T09:00:00Z' },
    { id: 'n-2', state: 'RECORDED', at: '2026-12-01T09:00:00Z' },
  ],
  complaints: [
    { id: 'c-1', status: 'NEW', receivedAt: '2026-12-02T10:00:00Z', text: 'A seam opened' },
    { id: 'c-2', status: 'CLOSED', receivedAt: '2026-11-01T10:00:00Z', text: 'Old one' },
  ],
  returns: [
    { id: 'r-1', status: 'REQUESTED', requestedAt: '2026-12-03T10:00:00Z', text: null },
    { id: 'r-2', status: 'CLOSED', requestedAt: '2026-11-01T10:00:00Z', text: 'Done' },
  ],
  legs: [],
  lostPages: [],
}

describe('owr-s2-f3: each of P\'s rows from its ONE fact — none when the fact is absent or not read', () => {
  it('rows 2-8 on us, in their words; a priced file ask, a closed complaint or return and a recorded notice make no row', () => {
    const rows = pWaitsOf(FULL, ALL)
    expect(kinds(rows)).toEqual(['HELD', 'DESIGN_CHANGE', 'FLOOR_ASK', 'FLOOR_ASK', 'FILE_ARRIVED', 'FILE_ASKED', 'CUSTOMER_ASKS_FILE', 'PAID_NOTICE', 'COMPLAINT', 'RETURN', 'LINES_WAIT', 'CUSTOMER_CHECKS_FILE'])
    expect(rows.every((row) => row.place === 'REQUEST')).toBe(true)
    const by = (kind: string) => rows.find((row) => row.kind === kind)!
    expect(by('HELD')).toMatchObject({ p: 2, on: 'US', words: { phrase: { key: 'waits.row.held', params: { why: 'Leather is late' } } }, door: { kind: 'go', tab: 'production', anchor: 'holds' } })
    expect(by('DESIGN_CHANGE')).toMatchObject({ p: 4, door: { kind: 'act', act: 'sendDesign' }, words: { phrase: { key: 'waits.row.designChange' } } })
    const [designer, leader] = rows.filter((row) => row.kind === 'FLOOR_ASK')
    expect(designer).toMatchObject({ p: 5, door: { kind: 'floorDone', callId: 'call-1' }, mine: true, words: { phrase: { key: 'waits.row.floor', params: { basket: 'B-0405' } }, nested: { to: { ns: 'flow', key: 'owr.floorAsk.to.DESIGNER' }, what: { ns: 'flow', key: 'owr.floorAsk.what.ASK_LOGO' } } } })
    // A team leader's ask: no door (P), so never "your turn"; no basket named: the bare words.
    expect(leader).toMatchObject({ door: { kind: 'none' }, mine: false, words: { phrase: { key: 'waits.row.floorBare' } } })
    expect(by('FILE_ARRIVED')).toMatchObject({ p: 6, mine: true, door: { kind: 'go', tab: 'files', anchor: 'asks' }, words: { phrase: { key: 'waits.row.fileArrived', params: { what: 'The logo in vector' } } } })
    expect(by('FILE_ASKED')).toMatchObject({ p: 6, mine: true, words: { phrase: { key: 'waits.row.fileUploads', params: { who: 'Sales', what: 'The size chart' } } } })
    expect(by('CUSTOMER_ASKS_FILE')).toMatchObject({ p: 6, on: 'US', words: { phrase: { key: 'waits.row.fileAsked', params: { what: 'The invoice copy' } } } })
    expect(by('PAID_NOTICE')).toMatchObject({ p: 7, mine: true, door: { kind: 'go', tab: 'money', anchor: 'payment-notices' }, words: { phrase: { key: 'waits.row.paid' } } })
    expect(by('COMPLAINT')).toMatchObject({ p: 8, words: { phrase: { key: 'waits.row.complaint', params: { text: 'A seam opened' } } }, door: { kind: 'go', tab: 'shipments' } })
    expect(by('RETURN')).toMatchObject({ p: 8, words: { phrase: { key: 'waits.row.returnBare' } } })
    expect(by('LINES_WAIT')).toMatchObject({ p: 12, on: 'BRAND', words: { phrase: { key: 'waits.row.linesWait', params: { count: 1 } } }, door: { kind: 'go', tab: 'files' } })
    expect(by('CUSTOMER_CHECKS_FILE')).toMatchObject({ p: 13, on: 'BRAND', words: { phrase: { key: 'waits.row.fileChecks', params: { what: 'The proof' } } } })
  })

  it('nothing read → no row (never a guess): no facts at all, a hold not held, a design not read, an older leg without its label', () => {
    expect(pWaitsOf({}, ALL)).toEqual([])
    expect(pWaitsOf({ hold: { held: false, why: null, since: null } }, ALL)).toEqual([])
    // The design's HELP / CHANGE only where THIS reader reads the order's design requests.
    expect(pWaitsOf({ design: { state: 'HELP', reads: false } }, ALL)).toEqual([])
    expect(kinds(pWaitsOf({ design: { state: 'HELP', reads: true } }, ALL))).toEqual(['DESIGN_HELP'])
    // Row 11: a leg at our warehouse whose label did not come; `label` absent (an older read): no row.
    expect(pWaitsOf({ legs: [{ shipmentId: 's-1', state: 'AT_OUR_WAREHOUSE', may: { arrived: false, sendOn: false } }] }, ALL)).toEqual([])
    expect(pWaitsOf({ legs: [{ shipmentId: 's-1', state: 'AT_OUR_WAREHOUSE', may: { arrived: false, sendOn: false }, label: true }] }, ALL)).toEqual([])
    expect(pWaitsOf({ legs: [{ shipmentId: 's-1', state: 'AT_OUR_WAREHOUSE', may: { arrived: false, sendOn: false }, label: false }] }, ALL)).toMatchObject([{ kind: 'LABEL', p: 11, on: 'BRAND', door: { kind: 'none' }, words: { phrase: { key: 'waits.row.label' } } }])
    // Row 15: the first print not read (absent) is no fact.
    expect(pWaitsOf({ status: 'CONFIRMED' }, ALL)).toEqual([])
    expect(kinds(pWaitsOf({ status: 'CONFIRMED', printedAt: null }, ALL))).toEqual(['NOT_PRINTED'])
    expect(pWaitsOf({ status: 'CONFIRMED', printedAt: '2026-11-20T09:00:00Z' }, ALL)).toEqual([])
  })

  it('Still to do: not printed, a lost page, choose how it ships, each draft / packed shipment (its hold says why)', () => {
    const todo = pWaitsOf({ status: 'READY', readyNow: 4, lostPages: [{ bundleId: 'b-1', basket: 'B-0405' }], shipments: [
      { id: 's-1', number: 'SP-0001', status: 'DRAFT' },
      { id: 's-2', number: 'SP-0002', status: 'PACKED', packedAt: '2026-12-01T09:00:00Z' },
      { id: 's-3', number: 'SP-0003', status: 'DRAFT', holds: [{ words: 'Waits for the balance', placedAt: '2026-12-02T09:00:00Z' }] },
      { id: 's-4', number: 'SP-0004', status: 'SHIPPED' },
    ] }, ALL)
    expect(todo.every((row) => row.group === 'todo' && row.on === 'US')).toBe(true)
    expect(todo.map((row) => [row.kind, keyOf(row), row.door.kind, row.mine])).toEqual([
      ['PAGE_LOST', 'waits.row.pageLost', 'act', true],
      ['CHOOSE_SHIP', 'waits.row.chooseShip', 'act', true],
      ['SHIPMENT', 'waits.row.shipDraft', 'shipment', true],
      ['SHIPMENT', 'waits.row.shipPacked', 'shipment', true],
      // A shipment on hold is nobody's turn (P: `s.hold ? []`).
      ['SHIPMENT', 'waits.row.shipHeld', 'shipment', false],
    ])
    expect(todo[2]!.words).toMatchObject({ phrase: { params: { number: 'SP-0001' } } })
    expect(todo[4]!.words).toMatchObject({ phrase: { params: { number: 'SP-0003', why: 'Waits for the balance' } } })
    // Ship… only for who may ship; else Open Shipments; neither: no door, nobody's turn.
    expect(pWaitsOf({ status: 'READY', readyNow: 4 }, { ...ALL, ship: false })[0]!.door).toEqual({ kind: 'go', tab: 'shipments', anchor: 'shipments' })
    expect(pWaitsOf({ status: 'READY', readyNow: 4 }, NOBODY)[0]).toMatchObject({ door: { kind: 'none' }, mine: false })
    expect(pWaitsOf({ status: 'READY', readyNow: 0 }, ALL)).toEqual([])
  })

  it('doors only for who may (the order\'s tabs and rights) and "your turn" only with a door', () => {
    const rows = pWaitsOf(FULL, NOBODY)
    for (const kind of ['HELD', 'DESIGN_CHANGE', 'FLOOR_ASK', 'PAID_NOTICE', 'COMPLAINT', 'RETURN']) expect(rows.filter((row) => row.kind === kind).every((row) => row.door.kind === 'none' && !row.mine), kind).toBe(true)
    // Files is every reader's tab: the file rows keep Open Files.
    expect(rows.filter((row) => row.kind.includes('FILE') || row.kind === 'LINES_WAIT').every((row) => row.door.kind === 'go')).toBe(true)
  })

  it('row 12 / 34: a size-grid line whose sizes come later waits (not a sized one, not a closed one, not once the order left)', () => {
    expect(sizesLaterOf(SIZE_LATER)).toBe(true)
    expect(sizesLaterOf(SIZED)).toBe(false)
    expect(sizesLaterOf({ ...SIZE_LATER, closedShort: { quantity: 1 } })).toBe(false)
    expect(sizesLaterOf({ ...SIZE_LATER, kind: 'MADE_TO_MEASURE' })).toBe(false)
    expect(waitingLinesOf({ lines: [SIZED, SIZE_LATER], life: 'IN_PRODUCTION' }).map((line) => line.id)).toEqual(['l-2'])
    for (const life of ['SHIPPED', 'AT_OUR_WAREHOUSE', 'DELIVERED', 'WITHDRAWN'] as const) expect(waitingLinesOf({ lines: [SIZE_LATER], life }), life).toEqual([])
    // Files › Waiting for files: the same lines, named as the Overview names a line; counted in the tab's answer line (yellow).
    const base = demoOrder('IN_PRODUCTION')
    const line = { ...base.lines[0]!, id: 'l-later', kind: 'SIZE_GRID', sizes: [{ ...base.lines[0]!.sizes[0]!, size: null }], closedShort: null }
    const waits = askWaitLinesOf({ ...base, lines: [line] }, null)
    expect(waits).toMatchObject([{ id: 'l-later', sizesLater: true }])
    expect(waits[0]!.label.length).toBeGreaterThan(0)
    expect(filesAnswerOfDesign({ total: 3, asks: [] }, 1)).toEqual({ tone: 'yellow', bold: [{ key: 'owr.files.count', params: { count: 3 } }], tail: { key: 'owr.files.waits', params: { count: 1 } } })
    expect(filesAnswerOfDesign({ total: 0, asks: [] }, 1).tone).toBe('yellow')
    expect(filesAnswerOfDesign({ total: 0, asks: [] }, 0).tone).toBe('emerald')
  })
})

describe('owr-s2-f3: ONE list — P\'s rows merge with today\'s; P\'s order and groups; ONE number', () => {
  const words = (en: string) => ({ en, it: `${en} (it)` })
  const blocker = (kind: string, on: 'US' | 'BRAND', since: string | null, ref: { type: string; id: string } | null = null, sub: 'REQUEST' | 'PROBLEM' | null = null, task: { kind: string; label: string } | null = null) => ({ kind, on, words: words(kind), since, ref, sub, task })
  const read = (blockers: ReturnType<typeof blocker>[]) => ({ headline: { ...HEADLINE, waiting: { ...HEADLINE.waiting, blockers } } })
  const request = (id: string, kind = 'CHANGE') => ({ id, kind, status: 'OPEN', counter: null }) as never
  const DEPOSIT = { id: 'd-1', quoteVersionId: null, orderId: 'o-1', kind: 'ACCONTO', depositPct: '30', currency: 'EUR', dueDate: '2026-11-04', fiscalDocument: 'TD02', fiscalRule: 'r', status: 'OPEN', paidAt: null, createdAt: '2026-10-28T15:00:00Z', link: null, stepKind: 'DEPOSIT', version: 1 } as DepositRequest

  it('today\'s rows that ARE P\'s: the customer\'s ask (1, P\'s words), the portal upload task (13), the payment steps (14: Open Money)', () => {
    const rows = waitingOf(
      read([
        blocker('BRAND_REQUEST', 'US', '2026-11-18T09:00:00Z', { type: 'OrderChangeRequest', id: 'r-1' }, 'REQUEST'),
        blocker('BRAND_REQUEST', 'US', '2026-11-19T09:00:00Z', { type: 'OrderChangeRequest', id: 'r-2' }, 'REQUEST'),
        blocker('PARTNER_TASK', 'BRAND', '2026-11-20T09:00:00Z', { type: 'PartnerTask', id: 'pt-1' }, null, { kind: 'UPLOAD_DOCUMENT', label: 'Logo' }),
        blocker('PARTNER_TASK', 'BRAND', '2026-11-21T09:00:00Z', { type: 'PartnerTask', id: 'pt-2' }, null, { kind: 'SIGN', label: 'Contract' }),
      ]),
      { requests: [request('r-1'), request('r-2', 'CANCEL')], approvals: [], recordPayment: false, deposits: [DEPOSIT], locale: 'en' },
    )
    const ask = rows.find((row) => row.ref?.id === 'r-1')!
    expect(ask).toMatchObject({ p: 1, words: { kind: 'phrase', phrase: { key: 'waits.row.ask' }, requestKind: 'CHANGE' }, door: { kind: 'answer', requestId: 'r-1' } })
    expect(rows.find((row) => row.ref?.id === 'r-2')!.words).toMatchObject({ phrase: { key: 'waits.row.cancel' } })
    expect(rows.find((row) => row.ref?.id === 'pt-1')).toMatchObject({ p: 13, words: { phrase: { key: 'waits.row.fileSends' } }, door: { kind: 'go', tab: 'files', anchor: 'asks' } })
    // Another portal task is today's row, as it was (kept after P's rows of its group).
    expect(rows.find((row) => row.ref?.id === 'pt-2')).toMatchObject({ door: { kind: 'their' } })
    expect(rows.find((row) => row.ref?.id === 'pt-2')!.p).toBeUndefined()
    expect(rows.find((row) => row.kind === 'DEPOSIT')).toMatchObject({ p: 14, door: { kind: 'go', tab: 'money', anchor: 'payments' } })
    // Without the Money tab (the designer): no door.
    expect(waitingOf(null, { requests: [], approvals: [], recordPayment: true, deposits: [DEPOSIT], locale: 'en', may: { money: false } })[0]!.door).toEqual({ kind: 'none' })
  })

  it('the card: P\'s rows first in each group in P\'s order, then today\'s other rows oldest first; Still to do = P\'s rows, then the steps', () => {
    const rows = waitingOf(
      read([
        blocker('BRAND_REQUEST', 'US', '2026-10-30T09:00:00Z', { type: 'ProductionIssue', id: 'p-1' }, 'PROBLEM'),
        blocker('BRAND_REQUEST', 'US', '2026-12-03T09:00:00Z', { type: 'OrderChangeRequest', id: 'r-1' }, 'REQUEST'),
        blocker('APPROVAL', 'BRAND', '2026-11-14T09:00:00Z', { type: 'ApprovalRequest', id: 'a-1' }),
      ]),
      { requests: [request('r-1')], approvals: [], recordPayment: true, deposits: [DEPOSIT], locale: 'en', facts: { ...FULL, status: 'READY', readyNow: 2 }, may: ALL },
    )
    const card = waitingCardOf(rows, null)
    // Each number's rows oldest first (row 6: the customer's own ask of 27 Nov, the arrived file of 28 Nov, the open ask of 29 Nov).
    expect(kinds(card.onUs)).toEqual(['BRAND_REQUEST', 'HELD', 'DESIGN_CHANGE', 'FLOOR_ASK', 'FLOOR_ASK', 'CUSTOMER_ASKS_FILE', 'FILE_ARRIVED', 'FILE_ASKED', 'PAID_NOTICE', 'COMPLAINT', 'RETURN', 'BRAND_REQUEST'])
    expect(card.onUs[0]!.sub).toBe('REQUEST')
    expect(card.onUs.at(-1)!.sub).toBe('PROBLEM') // kept: after P's rows
    expect(kinds(card.onCustomer)).toEqual(['LINES_WAIT', 'CUSTOMER_CHECKS_FILE', 'DEPOSIT', 'APPROVAL'])
    expect(kinds(card.todo)).toEqual(['CHOOSE_SHIP'])
    expect(card.nothing).toBe(false)
    expect(waitingCardOf([], null)).toEqual({ onUs: [], onCustomer: [], todo: [], still: [], also: [], nothing: true })
  })

  it('"your turn": the dot and its count read P\'s `mine` too; the Changes tab says the same of each row', () => {
    const rows = waitingOf(null, { requests: [], approvals: [], recordPayment: false, locale: 'en', facts: { status: 'CONFIRMED', printedAt: null, floorAsks: [LEADER_ASK] }, may: ALL })
    const card = waitingCardOf(rows, null)
    expect(changesDotOf(card)).toBe(true)
    expect(changesMineOf(card)).toBe(1) // not printed (my print), never the team leader's ask (no door)
    expect(changesDotOf(waitingCardOf(waitingOf(null, { requests: [], approvals: [], recordPayment: false, locale: 'en', facts: { status: 'CONFIRMED', printedAt: null }, may: NOBODY }), null))).toBe(false)
    expect(card.onUs.map((row) => waitingItemOf(row, { manage: true }))).toMatchObject([{ face: 'p', mine: false }])
    expect(card.todo.map((row) => waitingItemOf(row, { manage: true }))).toMatchObject([{ face: 'p', mine: true }])
  })

  it('0104-like: a floor ask beside an open deposit — card, badge, Open points and Changes › Waiting all say 2', () => {
    const order = { ...demoOrder('IN_PRODUCTION'), openApprovals: [], chain: { ...demoOrder('IN_PRODUCTION').chain, depositRequests: [DEPOSIT] } }
    const page = {
      production: { status: 'ready' as const, read: { ...PRODUCTION_READ, headline: { ...HEADLINE, waiting: { ...HEADLINE.waiting, blockers: [] } } } },
      requests: { value: [] },
      can: { recordPayment: false, manage: true, margin: false, viewWorkOrders: true, answerFloor: false },
      floorAsks: { asks: { value: [{ ...FLOOR_ASK, to: 'TEAM_LEADER' as const, typeCode: 'ASK_OTHER' as const, state: 'ASKED' as const, about: null, customerAskedAt: null, may: { askCustomer: false, giveAnswer: false } }] } },
    }
    const state = orderWaitingOf(order, page, 'en')
    if (state.status !== 'ready') throw new Error('ready')
    const counts = countsOf(state.card)
    // The card's count, the Changes badge (the same call), Open points (Where it is now: changesBadgeOf) and Changes › Waiting's groups.
    expect(changesBadgeOf(state.card)).toBe(2)
    expect(counts.onUs + counts.onCustomer + counts.still).toBe(2)
    expect(kinds(state.card.onUs)).toEqual(['FLOOR_ASK'])
    expect(kinds(state.card.onCustomer)).toEqual(['DEPOSIT'])
    // A wait is no amount: who has the order in hand, or may start its work, reads that it waits, without its name or a sum; a designer and the others read neither.
    const asRead = (can: Record<string, boolean>) => {
      const read = orderWaitingOf({ ...order, lines: demoOrder('IN_PRODUCTION').lines.map((line, at) => ({ ...line, priceToFollow: at === 0, closedShort: null, kind: 'SIZE_GRID' as const })) } as never, { ...page, can: { recordPayment: false, margin: false, viewWorkOrders: true, answerFloor: false, price: false, ...can } }, 'en') as Extract<ReturnType<typeof orderWaitingOf>, { status: 'ready' }>
      return JSON.stringify([read.card.onUs, read.card.onCustomer].flat().filter((row) => row.kind === 'DEPOSIT' || row.kind === 'NO_PRICE').map((row) => row.words))
    }
    for (const right of ['manage', 'printStart', 'viewPayments']) {
      const can = { [right]: true }
      expect(asRead(can)).toContain('waiting.payment')
      expect(asRead(can)).toContain('waits.row.priceTold')
      expect(asRead(can)).not.toMatch(/waiting\.deposit|row\.noPrice/)
    }
    expect(asRead({})).toBe('[]')
    expect(asRead({ price: true })).toMatch(/waits\.row\.noPrice.*waiting\.deposit\.open/)
    // Before the floor's asks are read (another tab first): one row, never a guess.
    expect(changesBadgeOf((orderWaitingOf(order, { ...page, floorAsks: null }, 'en') as Extract<ReturnType<typeof orderWaitingOf>, { status: 'ready' }>).card)).toBe(1)
  })

  it('orderWaitingOf hands the page\'s reads to P\'s rows: the hold\'s typed note, a lost page\'s basket NAME, the open complaint, the label', () => {
    const base = demoOrder('CONFIRMED')
    const order = { ...base, openApprovals: [], chain: { ...base.chain, printedAt: null, depositRequests: [] } }
    const headline = { ...HEADLINE, held: true, holds: [{ kind: 'PRODUCTION' as const, words: words('Production hold'), since: '2026-11-30' }], holdNotes: [{ workOrderId: 'wo-1', number: 'WO-1', kind: 'PRODUCTION', note: 'Waits for the leather', since: '2026-11-30T09:00:00Z' }], waiting: { ...HEADLINE.waiting, blockers: [] } }
    const state = orderWaitingOf(
      order,
      {
        production: { status: 'ready', read: { ...CONFIRMED_READ, headline } },
        requests: { value: [] },
        can: { recordPayment: false, manage: true, margin: false, viewWorkOrders: true, printStart: true },
        flow: { legs: [{ shipmentId: 's-1', state: 'AT_OUR_WAREHOUSE', may: { arrived: false, sendOn: false }, label: false }], design: { state: null, may: false, held: null, busy: false, problem: null }, notices: { rows: null, busy: null, problem: null, may: false }, baskets: [{ card: { bundleId: 'b-1', code: 'BN-NZ-0405-1', flags: { problem: { typeCode: 'PAPER', callId: 'call-p1' } } }, dept: null }, { card: { bundleId: 'b-2', code: 'BN-NZ-0406-1', flags: { problem: { typeCode: 'MACHINE', callId: 'call-p2' } } }, dept: null }] },
        links: { state: 'ready', links: { order: { id: base.id, number: base.number }, complaints: [{ id: 'c-1', number: 'CMP-1', status: 'TRIAGED', receivedAt: '2026-12-01T09:00:00Z', category: null, severity: null, answerDueOn: null, text: 'A seam opened' }], returns: null, rePromises: [], gates: [], asOf: '2026-12-04T09:00:00Z' }, busy: null, tell: {}, decline: null, said: null },
      },
      'it',
    )
    if (state.status !== 'ready') throw new Error('ready')
    const all = [...state.card.onUs, ...state.card.onCustomer, ...state.card.todo]
    expect(all.find((row) => row.kind === 'HELD')!.words).toMatchObject({ phrase: { params: { why: 'Waits for the leather' } } })
    expect(all.find((row) => row.kind === 'PAGE_LOST')!.words).toMatchObject({ phrase: { params: { basket: 'B-0405' } } })
    expect(all.filter((row) => row.kind === 'PAGE_LOST')).toHaveLength(1)
    expect(all.find((row) => row.kind === 'COMPLAINT')!.door).toEqual({ kind: 'go', tab: 'shipments', anchor: 'after-sales' })
    expect(all.find((row) => row.kind === 'NOT_PRINTED')!.door).toEqual({ kind: 'act', act: 'printStart' })
    // The order left? no — CONFIRMED: the leg's row is the customer's.
    expect(state.card.onCustomer.some((row) => row.kind === 'LABEL')).toBe(true)
  })
})

describe('owr-s2-f3: the words, en + it; the page wiring', () => {
  const KEYS = ['row.ask', 'row.cancel', 'row.held', 'row.heldBare', 'row.designHelp', 'row.designChange', 'row.floor', 'row.floorBare', 'row.fileArrived', 'row.fileAsked', 'row.fileUploads', 'row.paid', 'row.complaint', 'row.complaintBare', 'row.return', 'row.returnBare', 'row.label', 'row.linesWait_one', 'row.linesWait_other', 'row.fileSends', 'row.fileChecks', 'row.notPrinted', 'row.pageLost', 'row.chooseShip', 'row.shipDraft', 'row.shipPacked', 'row.shipHeld', 'row.shipHeldBare', 'door.production', 'door.money', 'door.files', 'door.shipments', 'door.floorDone', 'yourTurn', 'notice_one', 'notice_other', 'noticeNothing'].map((key) => `waits.${key}`)

  it('every new word in both languages with the same placeholders; P\'s English as written; the band\'s old notice words went', () => {
    for (const key of KEYS) {
      for (const locale of LOCALES) expect(CATALOGUE[locale].orders?.[key]?.trim(), `${locale} ${key}`).toBeTruthy()
      expect(placeholdersOf(CATALOGUE.it.orders?.[key] ?? ''), key).toEqual(placeholdersOf(CATALOGUE.en.orders?.[key] ?? ''))
    }
    expect(CATALOGUE.en.orders?.['waits.row.paid']).toBe('The customer says it paid: check the bank and record it')
    expect(CATALOGUE.en.orders?.['waits.row.notPrinted']).toBe('The pages and the basket cards are not printed yet')
    // gh-s1-walk (end-to-end walk E6, pin moved): the customer's "ask for help" and the office's "Give the graphics to the designer" both
    // make the designer follow the order — the row says what is true in both, never "the customer asks" when the office gave it.
    expect(CATALOGUE.en.orders?.['waits.row.designHelp']).toBe('The designer helps with the graphics')
    expect(CATALOGUE.it.orders?.['waits.row.designHelp']).toBe('Il designer aiuta con la grafica') // Q4: "grafica" in the office
    for (const gone of ['band.asks', 'band.moreRequests_one', 'band.decision_one', 'band.open', 'requests.more_one']) expect(CATALOGUE.en.orders?.[gone], gone).toBeUndefined()
    for (const locale of LOCALES) expect(CATALOGUE[locale]['file-asks']?.['waits.notHere']?.trim()).toBeTruthy()
  })

  it('a row says its words whole in both languages — the floor\'s words come from the flow catalogue', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      const flow = createTranslator(locale, messagesFor(locale, ['order-record-flow'])['order-record-flow']!)
      for (const row of [...pWaitsOf(FULL, ALL), ...pWaitsOf({ status: 'READY', readyNow: 1, shipments: [{ id: 's', number: 'SP-1', status: 'DRAFT' }] }, ALL)]) {
        const said = rowWordsOf(row, { t, kindWords: (kind) => kind, locale, customer: 'Alfa Moto', flow })
        expect(said, `${locale} ${row.key}`).not.toMatch(/\b(?:waits|owr)\.[a-zA-Z.]+/)
        expect(said, `${locale} ${row.key}`).not.toContain('{')
      }
    }
    const en = createTranslator('en', messagesFor('en', ['orders']).orders!)
    const flowEn = createTranslator('en', messagesFor('en', ['order-record-flow'])['order-record-flow']!)
    expect(rowWordsOf(pWaitsOf({ floorAsks: [FLOOR_ASK] }, ALL)[0]!, { t: en, kindWords: String, locale: 'en', customer: '', flow: flowEn })).toBe('The floor asks the designer: Logo missing (B-0405)')
  })

  it('the page: floor asks read on Overview, Changes and Production; the ONE notice; the windows mounted once; the "I paid" group went', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../OrderRecord.tsx')).toContain("enabled: tab === 'production' || tab === 'overview' || tab === 'changes'")
    const view = read('../view/OrderRecordView.tsx') + read('../view/OrderWindows.tsx')
    expect(view.match(/<PrintAgainWindow /g)?.length).toBe(1)
    expect(view.match(/<FloorDoneWindow /g)?.length).toBe(1)
    expect(view).toContain('<WaitActsContext.Provider value={waitActs')
    const section = read('../view/RequestsSection.tsx')
    expect(section).toContain("t('waits.notice', { count: asks.length })")
    expect(section).not.toContain("t('band.decision'")
    expect(read('../changes/view/WaitingSection.tsx')).not.toContain('NoticesWaitingRow')
    // The card draws every row: no "N more on Changes ›".
    expect(read('../view/overview/RequestsCard.tsx')).not.toContain('REQUESTS_SHOWN')
  })
})

describe('only what must be drawn waits for a mockup', () => {
  const line = (over: Record<string, unknown>) => ({ id: 'l-1', kind: 'SIZE_GRID', closedShort: false, quantity: 2, sizes: [{ size: '50', quantity: 2 }], hasMockup: false, ...over }) as never
  it('a product as it is waits for none; the customer’s own design does; an older read without the answer waits as before', () => {
    const count = (over: Record<string, unknown>) => waitingLinesOf({ lines: [line(over)], life: 'CONFIRMED' }).length
    expect([count({ mustBeDrawn: false }), count({ mustBeDrawn: true }), count({}), count({ mustBeDrawn: true, hasMockup: true })]).toEqual([0, 1, 1, 0])
    // Its sizes that are still open wait all the same.
    expect(count({ mustBeDrawn: false, sizes: [{ size: null }] })).toBe(1)
  })
})
