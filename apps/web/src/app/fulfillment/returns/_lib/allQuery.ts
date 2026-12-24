/**
 * Returns › All returns — what is on the screen, written in the address: the view, the search, the filters, the sort and the page. Back, a
 * new tab and a copied address then show the same rows, and the file has exactly them. The words of the older list ("status", "queue",
 * "q", "tab") are turned into these, for kept links and saved views. Pure: Node tests import it.
 */
import { GRADES, RETURN_SORTS, RETURN_VIEWS, type ReturnSort, type ReturnView } from '@nexus/shared/returns'
import type { ViewReader } from '../../../orders/_lib/allQuery'

export const FILTERS = ['channel', 'country', 'reason', 'grade', 'ships', 'product'] as const
export type FilterKey = (typeof FILTERS)[number]
export interface AllState { view: ReturnView; search: string; sort: ReturnSort; page: number; pageSize: number; filters: Record<FilterKey, string> }
export const PAGE_SIZES = [25, 50, 100, 200] as const
const NO_FILTERS = Object.fromEntries(FILTERS.map((key) => [key, ''])) as Record<FilterKey, string>
export const START: AllState = { view: 'all', search: '', sort: 'newest', page: 1, pageSize: 50, filters: NO_FILTERS }

type Params = Pick<URLSearchParams, 'get'>
const count = (value: string | null, other: number) => { const n = Math.trunc(Number(value)); return n > 0 ? n : other }
const ONLY_OLD = ['q', 'status', 'queue', 'tab', 'sortBy'] as const

export function readState(from: Params): AllState {
  const kept = ONLY_OLD.some((key) => from.get(key)) ? oldList(from) : null
  const params: Params = kept ? new URLSearchParams(kept) : from
  const [view, sort] = [params.get('view') ?? '', params.get('sort') ?? '']
  const size = count(params.get('pageSize'), START.pageSize)
  return {
    view: view in RETURN_VIEWS ? view as ReturnView : 'all', search: params.get('search') ?? '', sort: sort in RETURN_SORTS ? sort as ReturnSort : 'newest', page: count(params.get('page'), 1),
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : START.pageSize, filters: Object.fromEntries(FILTERS.map((key) => [key, params.get(key) ?? ''])) as Record<FilterKey, string>,
  }
}
/** What differs from a plain visit: a plain visit stays `/fulfillment/returns/all`. */
export function writeState(state: AllState): Record<string, string> {
  const all: Record<string, string> = { view: state.view === 'all' ? '' : state.view, search: state.search.trim(), sort: state.sort === 'newest' ? '' : state.sort, ...state.filters, page: state.page > 1 ? String(state.page) : '', pageSize: state.pageSize === START.pageSize ? '' : String(state.pageSize) }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value))
}
export const askOf = (state: AllState): string => new URLSearchParams(writeState(state)).toString()
/** The file: the rows of the screen, all pages; with ticks only those. */
export function fileOf(state: AllState, ids: readonly string[] = []): string {
  if (ids.length) return new URLSearchParams({ ids: ids.join(',') }).toString()
  const { page: _page, pageSize: _size, ...words } = writeState(state)
  return new URLSearchParams(words).toString()
}
export const filtersOn = (state: AllState): number => FILTERS.filter((key) => state.filters[key]).length
export const withoutFilters = (state: AllState): AllState => ({ ...state, search: '', page: 1, filters: NO_FILTERS })

// ── Columns ─────────────────────────────────────────────────────────

export const COLUMNS: ReadonlyArray<{ id: string; label: string; money?: boolean }> = [
  { id: 'return', label: 'Return' }, { id: 'item', label: 'Product' }, { id: 'buyer', label: 'Buyer and order' }, { id: 'why', label: 'Why' }, { id: 'step', label: 'Step' }, { id: 'goods', label: 'The goods' }, { id: 'money', label: 'The money' }, { id: 'cost', label: 'Costs us', money: true },
  { id: 'grade', label: 'Grade' }, { id: 'clock', label: 'Clock' }, { id: 'paid', label: 'The buyer paid' }, { id: 'back', label: 'Went back' }, { id: 'country', label: 'Country' }, { id: 'pieces', label: 'Pieces' },
]
export const SHOWN = COLUMNS.slice(0, 8).map((one) => one.id)

// ── The older list ──────────────────────────────────────────────────

/** Its states: one word held the goods and the money together. */
const VIEW_OF_STATE: Record<string, ReturnView> = { REQUESTED: 'open', AUTHORIZED: 'open', IN_TRANSIT: 'open', RECEIVED: 'open', INSPECTING: 'open', RESTOCKED: 'open', REFUNDED: 'paid' }
const SORT_OF: Record<string, ReturnSort> = { createdAt: 'newest', requestedAt: 'newest', refundCents: 'paid' }
export function oldList(params: Params): Record<string, string> | null {
  if (![...ONLY_OLD, 'channel', 'search'].some((key) => params.get(key))) return null
  const state = params.get('status') ?? ''
  const tab = params.get('tab')
  const by = SORT_OF[params.get('sortBy') ?? ''] ?? 'newest'
  return writeState({
    ...START, search: params.get('q') ?? params.get('search') ?? '', view: params.get('queue') ? 'open' : VIEW_OF_STATE[state] ?? 'all', sort: by === 'newest' && params.get('sortDir') === 'asc' ? 'oldest' : by,
    filters: { ...NO_FILTERS, channel: params.get('channel') === 'ALL' ? '' : params.get('channel') ?? '', ships: tab === 'FBA' ? 'AMAZON' : tab === 'NON_FBA' ? 'US' : '' },
  })
}
export const RETURN_VIEW_READER: ViewReader = { clean: (query) => writeState(readState(new URLSearchParams(query))), old: oldList, columns: COLUMNS }
export const GRADE_CHOICES = GRADES.map((grade) => ({ value: grade.id as string, label: grade.name }))
