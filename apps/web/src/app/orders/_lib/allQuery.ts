/**
 * Orders › All orders — what is on the screen, written in the address: the view, the search, the filters, the sort and the page.
 * Back, a new tab and a copied address then show the same rows, and the file has exactly them. Pure: Node tests import it.
 *
 * The addresses and the saved views of the older list keep working (`oldList`, `readView`): their words are turned into these.
 */
import { ORDER_COLUMNS, ORDER_SORTS, ORDER_VIEWS, type OrderColumn, type OrderSort, type OrderView } from '@nexus/shared/orders'
import { readBound } from '@/lib/typed-range'

/** A bound of the total as the server reads it: "12,5" and "12.5" are one number, "1.200" is 1200 (lib/typed-range.ts). */
const AMOUNTS: readonly string[] = ['totalFrom', 'totalTo']
export const amountText = (n: number | null): string => (n === null ? '' : String(n))
const filterText = (key: string, value: string | null): string => (value && AMOUNTS.includes(key) ? amountText(readBound(value)) : value ?? '')

export interface AllState {
  view: OrderView
  search: string
  sort: OrderSort
  page: number
  pageSize: number
  /** The filters by the name the server knows; an empty text = off. */
  filters: Record<FilterKey, string>
}
export const FILTERS = ['channel', 'country', 'ships', 'tags', 'dateFrom', 'dateTo', 'totalFrom', 'totalTo', 'orderType', 'hasReturn', 'hasRefund', 'awaitingPrice', 'reviewEligible', 'reviewStatus', 'marketplace', 'customerEmail'] as const
export type FilterKey = (typeof FILTERS)[number]
export const PAGE_SIZES = [25, 50, 100, 200] as const
const NO_FILTERS = Object.fromEntries(FILTERS.map((key) => [key, ''])) as Record<FilterKey, string>
export const START: AllState = { view: 'all', search: '', sort: 'newest', page: 1, pageSize: 50, filters: NO_FILTERS }

type Params = Pick<URLSearchParams, 'get'>
const oneOf = <T extends string>(list: readonly T[], value: string | null, other: T): T => list.find((x) => x === value) ?? other
const count = (value: string | null, other: number) => { const n = Math.trunc(Number(value)); return n > 0 ? n : other }

/** Words only the older list had: an address with one of them is read as that list meant it. */
const ONLY_OLD = ['status', 'noInvoice', 'showDeleted', 'deleted', 'lens', 'list', 'fulfillment', 'dateRange', 'sortBy'] as const
export function readState(from: Params): AllState {
  const kept = ONLY_OLD.some((key) => from.get(key)) ? oldList(from) : null
  const params: Params = kept ? new URLSearchParams(kept) : from
  const size = count(params.get('pageSize'), START.pageSize)
  return {
    view: oneOf(ORDER_VIEWS, params.get('view'), 'all'), search: params.get('search') ?? '', sort: oneOf(ORDER_SORTS, params.get('sort'), 'newest'), page: count(params.get('page'), 1),
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : START.pageSize, filters: Object.fromEntries(FILTERS.map((key) => [key, filterText(key, params.get(key))])) as Record<FilterKey, string>,
  }
}
/** What differs from a plain visit: a plain visit stays `/orders/all`. */
export function writeState(state: AllState): Record<string, string> {
  const all: Record<string, string> = {
    view: state.view === 'all' ? '' : state.view, search: state.search.trim(), sort: state.sort === 'newest' ? '' : state.sort, ...state.filters, page: state.page > 1 ? String(state.page) : '', pageSize: state.pageSize === START.pageSize ? '' : String(state.pageSize),
  }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value))
}
/** The question for the server: the same words, and the money only when a column of it is on the screen. */
export function askOf(state: AllState, columns: readonly string[]): string {
  const money = ORDER_COLUMNS.some((one) => 'money' in one && one.money && columns.includes(one.id))
  return new URLSearchParams({ ...writeState(state), ...(money ? { money: '1' } : {}) }).toString()
}
/** What a file has besides the columns of the screen, always at its end: where it goes, how to reach the buyer, and its days. */
const FILE_ONLY = ORDER_COLUMNS.flatMap((one) => ('file' in one ? [one.id] : []))
/** The file: the rows of the screen, all pages, the columns of the screen, then those a page does not show. */
export function fileOf(state: AllState, columns: readonly string[], ids: readonly string[] = []): string {
  const { page: _page, pageSize: _size, ...words } = writeState(state)
  const own = columns.flatMap((id) => (id === 'order' ? ['number', 'channel', 'boughtAt'] : [id])).filter((id) => ORDER_COLUMNS.some((one) => one.id === id))
  return new URLSearchParams({ ...words, columns: [...new Set([...own, 'country', ...FILE_ONLY])].join(','), ...(ids.length ? { ids: ids.join(',') } : {}) }).toString()
}
export const filtersOn = (state: AllState): number => {
  const f = state.filters
  return [f.channel, f.country, f.ships, f.tags, f.dateFrom || f.dateTo, f.totalFrom || f.totalTo, f.orderType, f.hasReturn, f.hasRefund, f.awaitingPrice, f.reviewEligible, f.reviewStatus, f.marketplace, f.customerEmail].filter(Boolean).length
}
export const withoutFilters = (state: AllState): AllState => ({ ...state, search: '', page: 1, filters: NO_FILTERS })

// ── Sorting by a press on the head ──────────────────────────────────

/** What a head can sort by, the first press first. The server sorts all pages; a column that is not here has no order of its own there. */
const HEADS: Record<string, ReadonlyArray<['asc' | 'desc', OrderSort]>> = {
  order: [['desc', 'newest'], ['asc', 'oldest']], buyer: [['asc', 'buyer']], shipBy: [['asc', 'ship_by']], total: [['desc', 'total_high'], ['asc', 'total_low']],
}
export const headOrders = (column: string): Array<'asc' | 'desc'> => (HEADS[column] ?? []).map(([way]) => way)
export const headSort = (column: string, sort: OrderSort): 'asc' | 'desc' | null => HEADS[column]?.find(([, id]) => id === sort)?.[0] ?? null
/** The sort that the arrows of the grid mean; no arrow = the usual one. */
export const sortOfHeads = (heads: ReadonlyArray<{ colId: string; sort?: 'asc' | 'desc' | null }>): OrderSort => {
  for (const { colId, sort } of heads) { const found = HEADS[colId]?.find(([way]) => way === sort); if (found) return found[1] }
  return 'newest'
}

// ── Columns ─────────────────────────────────────────────────────────

/** The columns of the list; `order` holds the number, the channel and the day in one cell. */
export const COLUMNS: ReadonlyArray<{ id: string; label: string; money?: boolean }> = [
  { id: 'order', label: 'Order' }, { id: 'items', label: 'Products' }, { id: 'buyer', label: 'Buyer' }, { id: 'state', label: 'State' }, { id: 'shipBy', label: 'Ship by' }, { id: 'ships', label: 'Who ships' }, { id: 'total', label: 'Total' }, { id: 'profit', label: 'Profit', money: true }, { id: 'tags', label: 'Tags' },
  { id: 'vat', label: 'VAT', money: true }, { id: 'fees', label: 'Channel fees', money: true }, { id: 'tracking', label: 'Tracking number' }, { id: 'invoice', label: 'Invoice' }, { id: 'country', label: 'Country' }, { id: 'account', label: 'Account' }, { id: 'warehouse', label: 'Warehouse' },
]
export const SHOWN = COLUMNS.slice(0, 9).map((one) => one.id)
/** Only columns that exist, in the person's order; the first ("Order", "Buyer") always stands. */
export function readColumns(value: unknown, columns: ReadonlyArray<{ id: string }> = COLUMNS): string[] | null {
  if (!Array.isArray(value)) return null
  const own = value.filter((id): id is string => columns.some((one) => one.id === id))
  const first = columns[0].id
  return own.length ? (own.includes(first) ? [...new Set(own)] : [first, ...new Set(own)]) : null
}

// ── The older list ──────────────────────────────────────────────────

const OLD_KEYS = ['status', 'noInvoice', 'showDeleted', 'deleted', 'lens', 'list', 'fulfillment', 'dateRange', 'sortBy', 'sortDir', ...FILTERS, 'search'] as const
const VIEW_OF_STATE: Record<string, OrderView> = { SHIPPED: 'shipped', DELIVERED: 'shipped', PARTIALLY_SHIPPED: 'shipped', RETURNED: 'returned', REFUNDED: 'returned', CANCELLED: 'cancelled', PROCESSING: 'to_ship', ON_HOLD: 'hold', PENDING: 'not_paid', AWAITING_PAYMENT: 'not_paid' }
const DAYS: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 }

/** The words of an address (or a saved view) of the older list as the words of this one; null = it is not one of it. */
export function oldList(params: Params, now = new Date()): Record<string, string> | null {
  if (!OLD_KEYS.some((key) => params.get(key))) return null
  const states = (params.get('status') ?? '').split(',').filter((state) => state && state !== 'ALL')
  const views = [...new Set(states.map((state) => VIEW_OF_STATE[state]))]
  const lens = params.get('lens') ?? params.get('list')
  // Unshipped was "processing and on hold" together: To ship holds what can move, On hold stands beside it.
  const view: OrderView = params.get('showDeleted') === 'true' || params.get('deleted') === 'true' ? 'trash' : params.get('noInvoice') === 'true' ? 'no_invoice' : lens === 'returns' ? 'returned' : views.includes('to_ship') ? 'to_ship' : views.length === 1 && views[0] ? views[0] : 'all'
  const [by, up] = [params.get('sortBy'), params.get('sortDir') === 'asc']
  const sort: OrderSort = by === 'totalPrice' ? (up ? 'total_low' : 'total_high') : by === 'customer' ? 'buyer' : up ? 'oldest' : 'newest'
  const days = DAYS[params.get('dateRange') ?? '']
  const method = params.get('fulfillment')
  const filters = Object.fromEntries(FILTERS.map((key) => [key, params.get(key) ?? ''])) as Record<FilterKey, string>
  if (days && !filters.dateFrom) filters.dateFrom = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10)
  if (!filters.ships && method) filters.ships = method === 'FBA' || method === 'AFN' ? 'AMAZON' : method === 'FBM' || method === 'MFN' ? 'US' : ''
  return writeState({ ...START, view, sort, search: params.get('search') ?? '', filters })
}

export interface OwnView { id: string; name: string; /** The words of the address. */ query: Record<string, string>; columns: string[] | null; /** From when all people were one user: read only. */ shared: boolean }
/** How a list reads its words back: orders by default, buyers with their own (`buyersQuery.ts`). */
export interface ViewReader { clean: (query: Record<string, string>) => Record<string, string>; old: (params: Params) => Record<string, string> | null; columns: ReadonlyArray<{ id: string }> }
export const ORDER_VIEW_READER: ViewReader = { clean: (query) => writeState(readState(new URLSearchParams(query))), old: oldList, columns: COLUMNS }
/** One row a person saved, now or on the older list. */
export function readView(row: { id: string; name: string; filters: unknown; legacyShared?: boolean }, reader: ViewReader = ORDER_VIEW_READER): OwnView {
  const kept = (row.filters && typeof row.filters === 'object' ? row.filters : {}) as { query?: unknown; columns?: unknown; page?: unknown }
  const words = (value: unknown): Record<string, string> => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).flatMap(([key, one]) => (typeof one === 'string' && one ? [[key, one]] : typeof one === 'boolean' && one ? [[key, 'true']] : Array.isArray(one) && one.length ? [[key, one.join(',')]] : [])))
  const own = kept.query ? words(kept.query) : reader.old(new URLSearchParams(words(kept.page ?? row.filters))) ?? {}
  return { id: row.id, name: row.name, query: reader.clean(own), columns: readColumns(kept.columns, reader.columns), shared: !!row.legacyShared }
}
/** The name under which a person's own columns are kept: no view, never shown as one. */
export const LAYOUT = 'My columns'
export const sameQuery = (a: Record<string, string>, b: Record<string, string>): boolean => {
  const plain = (q: Record<string, string>) => JSON.stringify(Object.entries(q).filter(([key]) => key !== 'page' && key !== 'pageSize').sort())
  return plain(a) === plain(b)
}
export type { OrderColumn }
