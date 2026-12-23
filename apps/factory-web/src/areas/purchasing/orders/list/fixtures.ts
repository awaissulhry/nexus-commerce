import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { at, canOf, inShell, PREFIX, ROLES, SITE, SITE_SOUTH, SUPPLIER_LIST, SUPPLIERS, type Role } from '../../../_shared/buying/fixtures'
import { order, ORDER_ROWS, ORDER_SUMMARY } from '../demo/fixtures'
import { SEND_CARDS, SEND_OUTCOMES } from '../demo/daily/fixtures'
import { NO_NEW_ORDER, type OrdersListModel, type SendManyModel } from '../model'
// B-W2b-333: What it blocks, Confirmed later than needed, the row verbs Resend link · Chase · Duplicate (made-up worklist).
import { chaseModel, CONFIRMED_LATE_ROWS, WORKLIST_ROWS } from '../depth/demo/fixtures'
import { lateRowId } from '../depth/view/ListDepth'
import { depthCanOf } from '../depth/model'
import { OrdersListView } from './view/OrdersListView'
// B-TH-240: Supplier replies and the New messages column (made-up conversations).
import type { WaitingReply } from '../api'
import { repliesByOrder } from './supplier-replies'
import { DEFAULT_TIME_ZONE } from '../../../../lib/i18n/clock'

/** B-W2b-24: a made-up next purchase order number (the series' next, not reserved). */
const NUMBER_PREVIEW = { companyId: '0190f0e2-6161-7000-8000-000000000001', kind: 'PURCHASE_ORDER' as const, date: '2026-10-31', code: 'MAIN', scopeKey: '2026', number: 'PO-2026-00018', fiscal: false, newPeriod: false, held: null }

/**
 * SCR-058 — Purchase orders (design purchasing.orders) with made-up orders only: the tiles "Where POs stand", the list
 * (drafts, sent and waiting, not confirmed after 48 h, changes proposed, confirmed by link, partly received, received,
 * declined), each saved view, a search, the selection with Export, New purchase order (an active supplier, a prospect,
 * a blocked one), and the states. Roles: Owner, Buyer, Planner and Warehouse (no money: no value column), Read-only,
 * Sales (none).
 */

export interface OrdersCase {
  role: Role
  model: OrdersListModel
}

const NOW = at(29, 11)

function listCase(role: Role, over: Partial<OrdersListModel> = {}): OrdersCase {
  const can = canOf(role)
  const rows = can.cost ? ORDER_ROWS : ORDER_ROWS.map(({ netAmount: _net, ...row }) => row)
  return {
    role,
    model: { prefix: PREFIX, can, view: 'all', q: '', rows: { items: rows, more: false, problem: null }, summary: ORDER_SUMMARY, sites: [SITE], asOf: NOW, live: 'live', updates: 0, notice: null, newOrder: null, timeZone: DEFAULT_TIME_ZONE, now: NOW, ...over },
  }
}

const only = (...statuses: string[]) => ORDER_ROWS.filter((row) => statuses.includes(row.status))

const SEND_IDS = SEND_CARDS.map((card) => card.id)
const sendMany = (over: Partial<SendManyModel> = {}): SendManyModel => ({ orderIds: SEND_IDS, cards: { status: 'ready', value: SEND_CARDS }, confirmBy: {}, message: '', sending: false, outcomes: null, problem: null, ...over })

function OrdersDesign({ model }: { model: OrdersCase }) {
  return inShell('/purchasing/orders', createElement(OrdersListView, { model: model.model }), model.role)
}

const WORKLIST = { status: 'ready' as const, rows: WORKLIST_ROWS, complete: true, confirmedLate: 2 }
function depthListCase(role: Role, over: Partial<OrdersListModel> = {}): OrdersCase {
  return listCase(role, { worklist: WORKLIST, depthCan: depthCanOf(ROLES[role]), ...over })
}
const lateView = (over: Partial<NonNullable<OrdersListModel['confirmedLate']>> = {}) => ({ view: 'confirmedLate' as const, confirmedLate: { rows: CONFIRMED_LATE_ROWS, more: false, problem: null, ...over } })
const CHASED = order('CONFIRMED', { id: ORDER_ROWS.find((row) => row.number === 'PO-2026-0005')!.id, number: 'PO-2026-0005', status: 'CHANGES_PROPOSED' })

const DEPTH_CASES = [
  { id: 'w2b-333-list', label: 'What it blocks: the customer and work orders the late or unconfirmed lines put at risk; the Confirmed later than needed tile', model: depthListCase('buyer') },
  { id: 'w2b-333-tile', label: 'Tile Confirmed later than needed → its saved view: each line, asked → the supplier’s day, days later, what it blocks', model: depthListCase('buyer', lateView()) },
  { id: 'w2b-333-tile-selection', label: 'Confirmed later than needed: rows selected, Export N', model: depthListCase('buyer', { ...lateView(), selected: CONFIRMED_LATE_ROWS.map(lateRowId) }) },
  { id: 'w2b-333-tile-empty', label: 'Confirmed later than needed: none', model: depthListCase('buyer', { ...lateView({ rows: [] }), worklist: { ...WORKLIST, confirmedLate: 0 } }) },
  { id: 'w2b-333-tile-loading', label: 'Confirmed later than needed: loading', model: depthListCase('buyer', lateView({ rows: null })) },
  { id: 'w2b-333-tile-error', label: 'Confirmed later than needed: couldn’t load (Try again)', model: depthListCase('buyer', lateView({ rows: null, problem: 'problem.offline' })) },
  { id: 'w2b-333-tile-at-least', label: 'The worklist read stopped at 5000 open lines: the tile says “at least”', model: depthListCase('buyer', { worklist: { ...WORKLIST, complete: false } }) },
  { id: 'w2b-333-worklist-failed', label: 'The worklist could not be read: the tile and What it blocks say “—”, never “nothing”', model: depthListCase('buyer', { worklist: { status: 'error', problem: 'problem.offline' } }) },
  { id: 'w2b-333-row-verbs', label: 'Row verbs: Open · Send (drafts) · Resend link · Chase · Duplicate · Cancel (⋯ of a sent order)', model: depthListCase('buyer'), note: 'Open ⋯ on PO-2026-0007 (sent): Resend link, Chase, Duplicate, Cancel; a draft offers Send and Duplicate.' },
  { id: 'w2b-333-chase', label: 'Chase from the list: the lines late or unconfirmed, the mail in the supplier’s language', model: depthListCase('buyer', { chase: chaseModel(CHASED) }) },
  { id: 'w2b-333-chase-done', label: 'Chase from the list: sent', model: depthListCase('buyer', { chase: chaseModel(CHASED, { done: { to: 'ordini@conceria-demo.example.com', at: at(29, 11, 40) } }) }) },
  { id: 'w2b-333-planner', label: 'Planner: What it blocks read only, no money, Chase and Duplicate absent', model: depthListCase('planner') },
  { id: 'w2b-333-offline', label: 'Offline: Chase held “Offline”', model: depthListCase('buyer', { live: 'offline', chase: chaseModel(CHASED) }) },
]

// ---- B-TH-240: Supplier replies — the purchase orders whose supplier wrote last (made-up messages; the one waiting rule) ----------------
const byNumber = (number: string) => ORDER_ROWS.find((row) => row.number === number)!
function reply(number: string, over: { author?: string | null; excerpt: string; at: string; minutes: number; amber?: boolean; calendar?: boolean }): WaitingReply {
  const order = byNumber(number)
  return {
    recordType: 'PurchaseOrder',
    recordId: order.id,
    label: order.number,
    companyId: order.companyId,
    party: { id: order.partyId, code: 'SUP', name: order.supplierName },
    lastMessage: { id: `${order.id.slice(0, -4)}9${number.slice(-3)}`, at: over.at, channel: 'EMAIL', authorName: over.author === undefined ? 'Marta Demo' : over.author, excerpt: over.excerpt },
    waiting: { since: over.at, workingMinutes: over.minutes, calendar: over.calendar ?? true, amber: over.amber ?? false, thresholdDays: 3 },
  }
}
const REPLIES: WaitingReply[] = [
  reply('PO-2026-0006', { excerpt: 'Possiamo consegnare il 10 dicembre invece del 3: va bene lo stesso?', at: at(24, 9, 15), minutes: 4 * 480 + 120, amber: true }),
  reply('PO-2026-0005', { author: null, excerpt: 'In allegato la nuova proposta di quantità per la riga 20.', at: at(29, 10, 5), minutes: 55 }),
  reply('PO-2026-0003', { author: 'Ufficio ordini', excerpt: 'Il secondo collo parte domani mattina.', at: at(28, 16, 40), minutes: 3 * 60 }),
]
const REPLY_ROWS = ORDER_ROWS.filter((row) => REPLIES.some((one) => one.recordId === row.id))
const UNREAD = { [byNumber('PO-2026-0006').id]: { newCount: 2, lastAt: at(24, 9, 15) }, [byNumber('PO-2026-0005').id]: { newCount: 1, lastAt: at(29, 10, 5) }, [byNumber('PO-2026-0003').id]: { newCount: 120, lastAt: at(28, 16, 40) } }
const repliesView = (over: Partial<OrdersListModel> = {}): Partial<OrdersListModel> => ({
  view: 'supplierReplies',
  rows: { items: REPLY_ROWS, more: false, problem: null },
  summary: { ...ORDER_SUMMARY, supplierReplies: REPLIES.length },
  replies: { status: 'ready', byOrder: repliesByOrder(REPLIES, REPLY_ROWS), complete: true },
  unread: UNREAD,
  ...over,
})

const TH3_240_CASES = [
  { id: 'th3-240-replies', label: 'Supplier replies: the orders whose supplier wrote last — who, the first words, when, waiting on us (amber past 3 working days), New messages', model: listCase('buyer', repliesView()), note: 'Each excerpt opens the order’s conversation at that message; the New messages cell at the first new one. No customer or brand on a supplier row.' },
  { id: 'th3-240-tile', label: 'The Supplier replies tile and the New messages column on every order', model: listCase('buyer', { summary: { ...ORDER_SUMMARY, supplierReplies: 3 }, unread: UNREAD }) },
  { id: 'th3-240-reading', label: 'Supplier replies: the orders are read, the messages are being read', model: listCase('buyer', repliesView({ replies: { status: 'loading' } })) },
  { id: 'th3-240-empty', label: 'Supplier replies: nothing waits on us (its own words, not an error)', model: listCase('buyer', repliesView({ rows: { items: [], more: false, problem: null }, summary: { ...ORDER_SUMMARY, supplierReplies: 0 }, replies: { status: 'ready', byOrder: {}, complete: true } })) },
  { id: 'th3-240-filtered-empty', label: 'Supplier replies with a search that matches nothing: Clear filters', model: listCase('buyer', repliesView({ q: 'zzz', rows: { items: [], more: false, problem: null } })) },
  { id: 'th3-240-messages-failed', label: 'Supplier replies: the orders are listed, the messages could not be read (“—”, never empty words)', model: listCase('buyer', repliesView({ replies: { status: 'error', problem: 'problem.offline' } })) },
  { id: 'th3-240-partial', label: 'Supplier replies: more than 1000 conversations wait (the line says only the first are in words)', model: listCase('buyer', repliesView({ summary: { ...ORDER_SUMMARY, supplierReplies: 1240 }, replies: { status: 'ready', byOrder: repliesByOrder(REPLIES, REPLY_ROWS), complete: false } })) },
  { id: 'th3-240-error', label: "Supplier replies: the list couldn't be read (Try again)", model: listCase('buyer', repliesView({ rows: { items: null, more: false, problem: 'problem.offline' }, summary: null, replies: { status: 'loading' }, asOf: null, live: 'offline' })) },
  { id: 'th3-240-offline', label: 'Supplier replies offline: the last rows with As of', model: listCase('buyer', repliesView({ live: 'offline' })) },
  { id: 'th3-240-loading', label: 'Supplier replies: loading', model: listCase('buyer', repliesView({ rows: { items: null, more: false, problem: null }, summary: null, replies: { status: 'loading' }, asOf: null, live: 'connecting' })) },
  { id: 'th3-240-no-threads', label: 'A reader without conversations (no threads.read): no tile, no view, no New messages column — never “0”', model: listCase('buyer', { can: { ...canOf('buyer'), threads: false }, summary: { ...ORDER_SUMMARY, supplierReplies: 0 } }) },
  { id: 'th3-240-planner', label: 'Planner (reads, no money): Supplier replies read only', model: listCase('planner', repliesView()) },
]
// ---- end B-TH-240

export const designScreen = defineDesignScreen<OrdersCase>({
  screen: 'SCR-058',
  title: 'Purchase orders',
  view: OrdersDesign,
  cases: [
    { id: 'list', label: 'Every order: the supplier’s answer in words, need and confirmed dates, the value (buyer)', model: listCase('buyer'), note: 'A sent order waits for the supplier’s link; a proposal links to its review.' },
    { id: 'tile-drafts', label: 'Tile: drafts to send', model: listCase('buyer', { view: 'drafts', rows: { items: only('DRAFT'), more: false, problem: null } }) },
    { id: 'tile-late', label: 'Tile: not confirmed after 48 h', model: listCase('buyer', { view: 'late', rows: { items: ORDER_ROWS.filter((row) => row.number === 'PO-2026-0006'), more: false, problem: null } }) },
    { id: 'tile-proposed', label: 'Tile: changes proposed (Today links here)', model: listCase('buyer', { view: 'proposed', rows: { items: only('CHANGES_PROPOSED'), more: false, problem: null } }) },
    { id: 'search', label: 'Search by number', model: listCase('buyer', { q: '0003', rows: { items: ORDER_ROWS.filter((row) => row.number.includes('0003')), more: false, problem: null } }) },
    { id: 'no-match', label: 'Nothing matches the filters', model: listCase('buyer', { q: 'zzz', rows: { items: [], more: false, problem: null } }) },
    { id: 'selection', label: 'Selection: Export N (CSV)', model: listCase('buyer', { selected: ORDER_ROWS.slice(0, 3).map((row) => row.id) }) },
    { id: 'more', label: 'More than a page: Show more in the footer', model: listCase('buyer', { rows: { items: ORDER_ROWS, more: true, problem: null } }) },
    { id: 'live', label: 'Live: 2 updates waiting', model: listCase('buyer', { updates: 2 }) },
    { id: 'keyboard', label: 'Keyboard: j / k on the rows', model: listCase('buyer', { focusRow: 2 }) },
    { id: 'new', label: 'New purchase order: suppliers, the delivery site, a requested date', model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER, suppliers: SUPPLIER_LIST, supplier: SUPPLIERS.tannery, siteId: SITE.id, requestedDate: '2026-11-18' } }) },
    { id: 'new-two-sites', label: 'New purchase order: two sites, none picked yet (held)', model: listCase('buyer', { sites: [SITE, SITE_SOUTH], newOrder: { ...NO_NEW_ORDER, suppliers: SUPPLIER_LIST, supplier: SUPPLIERS.fabric } }) },
    { id: 'new-prospect', label: 'New purchase order: a prospect (drafted, sent once approved)', model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER, query: 'couros', suppliers: [SUPPLIERS.prospect], supplier: SUPPLIERS.prospect, siteId: SITE.id } }) },
    { id: 'new-blocked', label: 'New purchase order: a blocked supplier (held with the reason)', model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER, query: 'blocc', suppliers: [SUPPLIERS.blocked], supplier: SUPPLIERS.blocked, siteId: SITE.id } }) },
    { id: 'new-loading', label: 'New purchase order: suppliers loading', model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER } }) },
    // B-W2b-24 (PLT-125): the number it will get (not reserved), and a migrated open order keeping its old number.
    {
      id: 'new-number',
      label: 'New purchase order: the number it will get',
      model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER, suppliers: SUPPLIER_LIST, supplier: SUPPLIERS.tannery, siteId: SITE.id, number: { kind: 'PURCHASE_ORDER', preview: { state: 'ready', value: NUMBER_PREVIEW }, canOverride: false, typed: null, dialog: null } } }),
      note: 'A buyer without numbering.override sees the next number only; it is given when the order is saved.',
    },
    {
      id: 'new-migrated',
      label: 'New purchase order: a migrated open order keeps its old number',
      model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER, suppliers: SUPPLIER_LIST, supplier: SUPPLIERS.tannery, siteId: SITE.id, number: { kind: 'PURCHASE_ORDER', preview: { state: 'ready', value: NUMBER_PREVIEW }, canOverride: true, typed: { number: 'OA-19-0412', reason: 'Open order of the old system' }, dialog: null } } }),
      note: 'Typed in the popup (numbering.override): the API checks it again and keeps the reason in the order\'s history.',
    },
    {
      id: 'new-override',
      label: 'New purchase order: Type a number for a migrated document (refused at once)',
      model: listCase('buyer', { newOrder: { ...NO_NEW_ORDER, suppliers: SUPPLIER_LIST, supplier: SUPPLIERS.tannery, siteId: SITE.id, number: { kind: 'PURCHASE_ORDER', preview: { state: 'ready', value: NUMBER_PREVIEW }, canOverride: true, typed: null, dialog: { kind: 'PURCHASE_ORDER', number: 'PO-2026-00040', reason: 'Carried over', check: 'refused', refusal: 'future' } } } }),
    },
    { id: 'shortcuts', label: 'Keyboard shortcuts (?)', model: listCase('buyer', { helpOpen: true }) },
    { id: 'empty', label: 'First day: no purchase order yet', model: listCase('buyer', { rows: { items: [], more: false, problem: null }, summary: { drafts: 0, waiting: 0, notConfirmedAfter48h: 0, changesProposed: 0, declined: 0 } }) },
    { id: 'loading', label: 'Loading', model: listCase('buyer', { rows: { items: null, more: false, problem: null }, summary: null, asOf: null, live: 'connecting' }) },
    { id: 'error', label: "The list couldn't be read", model: listCase('buyer', { rows: { items: null, more: false, problem: 'problem.offline' }, summary: null, asOf: null, live: 'offline' }) },
    { id: 'owner', label: 'Owner: everything', model: listCase('owner') },
    { id: 'planner', label: 'Planner: reads, no money (no value column), New held', model: listCase('planner') },
    { id: 'warehouse', label: 'Warehouse: reads the orders it receives against, no money', model: listCase('warehouse') },
    { id: 'read-only', label: 'Read-only: reads, nothing written', model: listCase('readOnly') },
    { id: 'sales', label: 'Sales: no purchasing.view — the page says so', model: listCase('sales') },
    // B-W2a-69: Due this week · Late (tiles = saved views), the confirm-by, Expected, Send n.
    { id: 'w2a-tile-due', label: 'Tile: due this week (an open line expected from today to Sunday)', model: listCase('buyer', { view: 'dueThisWeek', rows: { items: ORDER_ROWS.filter((row) => row.delivery === 'THIS_WEEK'), more: false, problem: null } }) },
    { id: 'w2a-tile-late', label: 'Tile: late (an open line expected before today)', model: listCase('buyer', { view: 'deliveryLate', rows: { items: ORDER_ROWS.filter((row) => row.delivery === 'LATE'), more: false, problem: null } }) },
    { id: 'w2a-past-confirm-by', label: 'Rows ▾ Past the confirm-by (the supplier did not answer in time)', model: listCase('buyer', { view: 'pastConfirmBy', rows: { items: ORDER_ROWS.filter((row) => row.number === 'PO-2026-0006'), more: false, problem: null } }) },
    { id: 'w2a-tiles-unknown', label: 'Tiles: due this week and late unknown (too many open lines) — “—”, never 0', model: listCase('buyer', { summary: { ...ORDER_SUMMARY, dueThisWeek: null, late: null } }) },
    { id: 'w2a-selection-send', label: 'Selection: Send N (the drafts among the rows) · Export N', model: listCase('buyer', { selected: ORDER_ROWS.slice(0, 3).map((row) => row.id) }) },
    { id: 'w2a-selection-send-held', label: 'Selection without a draft: Send held with the reason', model: listCase('buyer', { selected: ORDER_ROWS.slice(2, 4).map((row) => row.id) }) },
    { id: 'w2a-send-many', label: 'Send n: one card per supplier; confirm by per order; one held by a check, one not a draft', model: listCase('buyer', { sendMany: sendMany({ message: 'Grazie, attendiamo conferma.' }) }) },
    { id: 'w2a-send-many-reading', label: 'Send n: the checks being read', model: listCase('buyer', { sendMany: sendMany({ cards: { status: 'loading' } }) }) },
    { id: 'w2a-send-many-failed', label: 'Send n: the checks could not be read (Try again)', model: listCase('buyer', { sendMany: sendMany({ cards: { status: 'error', problem: 'problem.offline' } }) }) },
    { id: 'w2a-send-many-sending', label: 'Send n: sending', model: listCase('buyer', { sendMany: sendMany({ sending: true }) }) },
    { id: 'w2a-send-many-done', label: 'Send n: done — sent to whom, the confirm-by, one refused (changed meanwhile)', model: listCase('buyer', { sendMany: sendMany({ outcomes: SEND_OUTCOMES }) }) },
    { id: 'w2a-send-many-offline', label: 'Send n held: offline', model: listCase('buyer', { live: 'offline', sendMany: sendMany() }) },
    { id: 'w2a-send-many-no-right', label: 'Send n held: no purchasing.send (planner)', model: listCase('planner', { sendMany: sendMany() }) },
    ...DEPTH_CASES,
    ...TH3_240_CASES, // B-TH-240
  ],
})
