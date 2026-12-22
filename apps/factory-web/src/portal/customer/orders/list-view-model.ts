import { Reply } from 'lucide-react'
import { groupOf } from '@nexus/factory-domain/sales/portal-orders/status'
import { piecesKept } from '@nexus/factory-domain/sales/orders/orders' // next round 2026-12-18 (PR-2's leftover)
import type { Locale } from '../../../lib/i18n/locales'
import { customerStateChipOf, type Door, type MarkChipModel, type PromiseCellModel, type ShippedCellModel, type StateChipModel } from '../../../lib/order-cells/model'
import { CUSTOMER_GROUP_ICON, CUSTOMER_GROUPS, isCustomerGroup, type CustomerGroup } from '../../../lib/order-groups/groups'
import type { GroupCount } from '../../../lib/order-groups/view/GroupsBand'
import type { RequestRow } from '../requests/api'
import { matchesSearch, requestHref, requestOrder, stateTone } from '../requests/model'
import type { OrderRow, OrdersRead } from './api'
import type { SheetDepartmentStep } from '../../../lib/orders-sheet/model'
import { kindKey, recordHref, threadHref, yoursOf, type ListRow } from './model'

/**
 * pg-w2 (portal grid plan § 3, § 5 pg-3.1; 18-lead-settles Z3–Z8, Z16; 10-design § 1) — Orders & requests on the shared parts, pure:
 * the customer's rows turned into the view models of the shared cells (lib/order-cells) and the groups band (lib/order-groups,
 * face customer). The band's numbers are ONLY the server's (the sheet answer's `groups`, `open`, `needsYou`: counted over the party's
 * own rows, before the search) — "—" while read or when the answer has none, never a count made here. Every cell is a door (the
 * order's page, its Shipments tab, its conversation; a request's page); a catalogue request has no page, its cells stay plain (Z7).
 * No office series anywhere (a parcel is named by its order, D6). No call, no React.
 */

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** The words a row is said in: `portal-orders` (the host's), `order-list` (the shared parts' customer face) and days (owr-s2-3: no money in the List). */
export interface ListWords {
  readonly t: Translate
  readonly list: Translate
  readonly locale: Locale
  readonly day: (iso: string) => string
}

// ── the groups and the address ──────────────────────────────────────────────────────────────────────────────────────────

/** N33: the address with another filter bar term ('' : none); the rest of it (the group, the search, the view) stays. */
export function termQuery(address: string, f: string): string {
  const params = new URLSearchParams(address)
  if (f) params.set('f', f)
  else params.delete('f')
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * "Show more": the next page's offset is the server's own. The server pages the orders and Sent orders (`count` counts only them); the
 * drafts come beside its FIRST page and are never counted, so the rows held minus the drafts. The length of every row held skipped as
 * many orders as page 1 had drafts.
 */
// PR-16: nor a withdrawn or refused request (the sheet's `withdrawn=true` rows: never counted by the server, so never an offset).
export const nextOffsetOf = (rows: readonly Pick<OrderRow, 'kind' | 'life'>[]): number => rows.filter((row) => row.kind !== 'DRAFT' && !(row.kind === 'REQUEST' && row.life === 'WITHDRAWN')).length

/** The group the address names (`?chip=<GROUP>`); anything else (an older address's chip) is everything open. */
export const groupOfAddress = (value: string | null | undefined): CustomerGroup | null => (isCustomerGroup(value) ? value : null)

/** The list's address: the group shown (none: everything open, the default), the search and (N33) the filter bar's term. */
export function groupQuery(group: CustomerGroup | null, q: string, f = ''): string {
  const params = new URLSearchParams()
  if (group) params.set('chip', group)
  if (q.trim()) params.set('q', q.trim())
  if (f) params.set('f', f)
  const text = params.toString()
  return text ? `?${text}` : ''
}

/** Whether a group holds orders (Closed requests holds the customer's ended requests only). */
export const holdsOrders = (group: CustomerGroup | null): boolean => group !== 'CLOSED_REQUESTS'

/**
 * The chip of the orders' read for a group (the server's own chips): everything open = Open, Requests = Requested (the orders and
 * catalogue requests that wait for our yes), Shipped holds partly shipped; Closed requests reads Open only for the band's numbers.
 */
export function sheetChipOf(group: CustomerGroup | null): string {
  if (group === null || group === 'CLOSED_REQUESTS') return 'OPEN'
  if (group === 'REQUESTS') return 'REQUESTED'
  return group
}

/**
 * The customer's requests (inquiries) a group shows, by the domain's ONE rule (the server counts them by it): under everything open
 * and Requests the open ones, except those whose order waits for our yes (their order row carries them: never twice); under Closed
 * requests the declined, closed and withdrawn ones (never vanished); none in the order groups.
 */
export function requestsOf(group: CustomerGroup | null, rows: readonly RequestRow[]): RequestRow[] {
  const shown: CustomerGroup | null = group === null || group === 'REQUESTS' ? 'REQUESTS' : group === 'CLOSED_REQUESTS' ? 'CLOSED_REQUESTS' : null
  return shown ? rows.filter((row) => groupOf({ kind: 'INQUIRY', state: row.state.code }) === shown) : []
}

/** The rows of the list: the group's requests that match the search (the one that needs you on top), then the orders read. */
export function listRowsOf(group: CustomerGroup | null, q: string, requests: readonly RequestRow[], orders: readonly OrderRow[], locale: Locale): ListRow[] {
  const asked = requestOrder(requestsOf(group, requests).filter((row) => matchesSearch(row, q, locale)))
  return [...asked.map((request): ListRow => ({ kind: 'request', id: request.id, request })), ...(holdsOrders(group) ? orders.map((order): ListRow => ({ kind: 'order', id: order.id, order })) : [])]
}

// ── the band: the server's numbers only (Z3) ────────────────────────────────────────────────────────────────────────────

export interface ListBand {
  readonly groups: readonly GroupCount[]
  /** Every open order and request (the server's `open`); null: not read, or not in the answer. */
  readonly total: number | null
  /** How many need the customer's answer (the server's `needsYou`); null: not read, or not in the answer. */
  readonly needsYou: number | null
  readonly shown: CustomerGroup | null
  readonly state: 'ready' | 'reading' | 'failed'
}

/**
 * The band of the groups from the sheet answer: each group's count as the server counted it (null — "—" — while the first read
 * runs, or when an older answer has no `groups`: then no group is a door, since nothing says what it holds). Never summed here.
 */
export function bandOf(read: Pick<OrdersRead, 'groups' | 'open' | 'needsYou'> | null, state: 'loading' | 'error' | 'ready', shown: CustomerGroup | null): ListBand {
  const counted = read?.groups ?? null
  const groups = CUSTOMER_GROUPS.map((group): GroupCount => ({ group, count: counted?.find((entry) => entry.group === group)?.count ?? null, door: counted !== null }))
  return {
    groups,
    total: read?.open ?? null,
    needsYou: read?.needsYou ?? null,
    shown,
    state: read ? 'ready' : state === 'error' ? 'failed' : 'reading',
  }
}

/** The toolbar's count: the orders the read counts for the group (none under Closed requests) and the group's requests shown. */
export function countOf(read: Pick<OrdersRead, 'count'> | null, group: CustomerGroup | null, requestsShown: number): number | null {
  if (!read) return null
  return (holdsOrders(group) ? read.count : 0) + requestsShown
}

// ── the room: no sideways scroll, no dead space (D8; Z16 P1, P2; 10-design § 1.4) ──────────────────────────────────────────

/**
 * owr-s2-3 (P2; prototype portal.js portalOrders, the List): the design's six columns — picture · Order · Pieces · Where it is (+ the
 * department bar) · Promised · Last news. The widths (px) at 1440: 58 + 200 + 96 + 240 + 120 + 240 = 954 of the grid's 1138; Order,
 * Where it is and Last news share the rest (flex), at 1920 too: no dead space, no sideways scroll. The rest the List showed before
 * (Ordered, Shipped, Net value, New messages, the office-ticked columns) is on the order page, in the Sheet and in Download (Excel).
 */
export const LIST_WIDTHS = Object.freeze({ picture: 58, number: 200, pieces: 96, whereItIs: 240, promised: 120, lastNews: 240 })
// ── one row's cells ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ListRowView {
  readonly id: string
  readonly kind: 'order' | 'request' | 'catalogue'
  /** The row's page (its order, its request); a catalogue request has none: its cells stay plain (Z7). */
  readonly href: string | null
  /** Number: the strong door ("Your order 12", "Your request 7") and its quiet line (the PO; a request's subject, H1). */
  readonly number: { readonly text: string; readonly sub: string | null; readonly door: Door }
  /** An order's picture is read (D4); a request has none (P5). */
  readonly picture: boolean
  /** Where it is: the status chip and at most ONE mark ("Needs your answer", orders only: Z16 P3); the cell opens the row's page. */
  readonly state: StateChipModel
  readonly mark: MarkChipModel | null
  readonly door: Door
  readonly promise: PromiseCellModel
  /** Shipped: an order's bar (its door the Shipments tab, the next parcel its tip); a request's pieces asked. */
  readonly shipped: { readonly bar: ShippedCellModel } | { readonly asked: string }
  /** New messages: the bubble's door (the request's page; the order with its conversation shown) and the record's name. */
  readonly messages: { readonly href: string | null; readonly record: string }
  /** owr-s2-3 (P2): the pieces of the order or the request ("3 pieces" in the Pieces column). */
  readonly pieces: number
  /** owr-s2-3 (P2): the department bar under Where it is (an order's route; a Draft or Sent order every step to come); none: no bar. */
  readonly departments: readonly SheetDepartmentStep[]
  /** owr-s2-3 (P2): the last news of the row — the newest line of its log the customer reads (its key and time); null: none read. */
  readonly lastNews: { readonly action: string; readonly at: string } | null
}

const STEP_STATE: Readonly<Record<'DONE' | 'NOW' | 'TO_COME', SheetDepartmentStep['state']>> = { DONE: 'done', NOW: 'now', TO_COME: 'later' }
/** An order row's departments as the bar draws them (the read's numbers and states). */
const stepsOf = (order: Pick<OrderRow, 'departments'>): SheetDepartmentStep[] => (order.departments ?? []).map((step) => ({ no: step.no, state: STEP_STATE[step.state] }))

const dayOf = (value: string | null | undefined, words: ListWords): string | null => (value ? words.day(value.slice(0, 10)) : null)

/**
 * Next round 2026-12-18 (PR-2's leftover): an order row's PIECES — what stays of its goods, the pieces closed short taken off (the order
 * page's piecesKept, ONE rule for the list, the Sheet and the overview). A Draft / Sent order has none closed short.
 */
export const piecesOfRow = (pieces: Pick<OrderRow['pieces'], 'ordered' | 'closedShort'>): number => piecesKept(pieces.ordered, pieces.closedShort)

/** The next parcel in words, named by the order (D6: never the office's shipment series); null without its order's own number, its place or a day. */
export function nextParcelOf(order: Pick<OrderRow, 'yourNumber' | 'nextShipment'>, words: ListWords): string | null {
  const next = order.nextShipment
  const seq = order.yourNumber?.seq
  const day = next ? (next.expectedDeliveryAt ?? next.date) : null
  if (!next || seq === undefined || typeof next.parcel !== 'number' || !day) return null
  return words.list('customer.shipped.tip', { name: words.list('customer.shipped.parcel', { order: seq, n: next.parcel }), date: words.day(day.slice(0, 10)) })
}

/** One row as the shared cells draw it (the customer's own words; every number from the read). */
export function rowViewOf(row: ListRow, input: { readonly prefix: string; readonly words: ListWords }): ListRowView {
  const { prefix, words } = input
  const { t, list, locale } = words
  const yours = yoursOf(row, locale)
  const name = yours ?? t(kindKey(row))
  if (row.kind === 'request') {
    const request = row.request
    const href = requestHref(prefix, request.id, { email: true }) // FR-10 (R2 #3): an e-mail request — the route reads only it
    const door: Door = { href, tip: { key: 'row.openRequest' } }
    const open = request.state.open
    return {
      id: row.id,
      kind: 'request',
      href,
      number: { text: name, sub: request.subject || null, door },
      picture: false,
      state: { words: request.state.words[locale], tone: open ? stateTone(request.state.code) : 'neutral', mark: open ? CUSTOMER_GROUP_ICON.REQUESTS : CUSTOMER_GROUP_ICON.CLOSED_REQUESTS, ...(open ? {} : { line: true }) },
      mark: null, // a request's own chip already says "We need something from you" (one fact once, Z16 P3)
      door,
      promise: { face: 'customer', of: 'wanted', day: dayOf(request.wantedDate, words), door },
      shipped: { asked: request.pieces > 0 ? list('customer.shipped.asked', { count: request.pieces }) : '—' },
      messages: { href: threadHref(prefix, row), record: name },
      pieces: request.pieces,
      departments: [],
      lastNews: null,
    }
  }
  const order = row.order
  const po = order.customerRef ? t('list.yourPo', { ref: order.customerRef }) : null
  const state = customerStateChipOf(order.status, order.words[locale])
  const promise = (door: Door): PromiseCellModel =>
    order.promiseDate
      ? { face: 'customer', of: 'promise', day: dayOf(order.promiseDate, words), was: order.promiseMoved && order.originalPromiseDate ? dayOf(order.originalPromiseDate, words) : null, door }
      : order.requestedDate
        ? { face: 'customer', of: 'asked', day: dayOf(order.requestedDate, words), door }
        : { face: 'customer', of: 'promise', day: null, door }
  if (order.kind === 'REQUEST') {
    // Z7: an order request (not decided yet) has no page and no own number; plain cells. pg-fx4 (Z5): its Number is its subject (line 2
    // its PO), else its PO (line 2 the kind's words), else the kind's words — "Order request", never "Catalogue".
    const subject = order.subject?.trim() || null
    const kind = t(kindKey(row))
    const number = subject ? { text: subject, sub: po } : po ? { text: po, sub: kind } : { text: kind, sub: null }
    return {
      id: row.id,
      kind: 'catalogue',
      href: null,
      number: { ...number, door: null },
      picture: false,
      state,
      mark: null,
      door: null,
      promise: promise(null),
      shipped: { asked: list('customer.shipped.asked', { count: order.pieces.ordered }) },
      messages: { href: null, record: number.text },
      pieces: order.pieces.ordered,
      departments: stepsOf(order),
      lastNews: order.lastNews ?? null,
    }
  }
  const href = recordHref(prefix, order.id)
  const door: Door = { href, tip: { key: 'row.open' } }
  return {
    id: row.id,
    kind: 'order',
    href,
    number: { text: yours ?? po ?? t(kindKey(row)), sub: yours ? po : null, door },
    picture: true,
    state,
    // Z4, Z16 P3: the row's ONE mark — a re-confirm asked of the customer (the server's `needsYou`).
    mark: order.needsYou ? { tone: 'warning', mark: Reply, head: list('customer.mark.needsYou') } : null,
    door,
    promise: promise(door),
    shipped: { bar: { shipped: order.pieces.shipped, units: piecesOfRow(order.pieces), record: name, door: { href: recordHref(prefix, order.id, 'shipments'), tip: { key: 'row.shipments' } }, tip: nextParcelOf(order, words) } },
    messages: { href: threadHref(prefix, row), record: name },
    pieces: piecesOfRow(order.pieces),
    departments: stepsOf(order),
    lastNews: order.lastNews ?? null,
  }
}
