/** Purchase orders — what the page's address holds (`?view=late&supplier=…&po=…`), and the keys of the old page. Pure. */
import { STATE_WORDS } from '../_buying/buyingWords'
import type { OrderState, OrderView } from '../_buying/types'

export type OrdersView = OrderView | 'repeat'
export const ORDER_VIEWS: readonly OrdersView[] = ['to-send', 'with-supplier', 'late', 'on-the-way', 'received', 'all', 'repeat', 'trash']
export const SORTS = ['due', 'new', 'old', 'value', 'supplier', 'number'] as const
export type OrderSort = (typeof SORTS)[number]
export const PAGE_SIZES = [25, 50, 100, 200] as const
export type MailFilter = '' | 'failed' | 'not_opened' | 'opened'
export interface OrdersState { view: OrdersView; q: string; suppliers: string[]; warehouse: string; currency: string; mail: MailFilter; /** Where an order stands; none: every state. */ states: OrderState[]; /** Only orders whose pieces came in without a rate or a price. */ cost: '' | 'not_sure'; dueFrom: string; dueTo: string; minCents: string; maxCents: string; sort: OrderSort; page: number; pageSize: number }
export const START: OrdersState = { view: 'to-send', q: '', suppliers: [], warehouse: '', currency: '', mail: '', states: [], cost: '', dueFrom: '', dueTo: '', minCents: '', maxCents: '', sort: 'due', page: 1, pageSize: 50 }
export const PO_PAGE = '/fulfillment/replenishment/purchase-orders'
export const PO_TABS = ['lines', 'costs', 'messages', 'changes', 'history'] as const
export type PoTab = (typeof PO_TABS)[number]
/** The keys of the two windows: kept when the list's own state changes. */
const WINDOW_KEYS = ['po', 'tab', 'new'] as const

const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '')
const whole = (v: string | null) => (v && /^\d{1,12}$/.test(v) ? v : '')
/** The states a filter offers, in the order of an order's life. */
export const STATE_CHOICES = (Object.keys(STATE_WORDS) as OrderState[]).map((value) => ({ value, label: STATE_WORDS[value] }))
/** An old link that named one state with a word of its own shows just that one. */
const OLD_STATE: Record<string, OrderState> = { REVIEW: 'waits_for_yes', APPROVED: 'not_sent', CONFIRMED: 'confirmed', ACKNOWLEDGED: 'confirmed', CANCELLED: 'cancelled' }
const list = (v: string | null) => (v ? [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 50) : [])
/** The old page's `?status=`: the view that holds these orders now. */
const OLD_STATUS: Record<string, OrdersView> = { DRAFT: 'to-send', REVIEW: 'to-send', APPROVED: 'to-send', SUBMITTED: 'with-supplier', ACKNOWLEDGED: 'with-supplier', CONFIRMED: 'with-supplier', PARTIAL: 'on-the-way', RECEIVED: 'received', CANCELLED: 'all', ALL: 'all' }

export function parseOrders(query: string): OrdersState {
  const p = new URLSearchParams(query)
  const status = list(p.get('status')?.toUpperCase() ?? null)
  const old: OrdersView | null = p.get('deleted') === 'true' ? 'trash' : p.get('lateOnly') === 'true' || p.get('late') === '1' ? 'late' : status.length ? (status.every((s) => OLD_STATUS[s] === OLD_STATUS[status[0]]) && OLD_STATUS[status[0]]) || 'all' : null
  const view = ORDER_VIEWS.includes(p.get('view') as OrdersView) ? (p.get('view') as OrdersView) : old
  const suppliers = list(p.get('supplier') ?? p.get('supplierIds') ?? p.get('supplierId'))
  // An old link with only a filter in it showed every state.
  const filtered = suppliers.length || p.get('search') || p.get('warehouseId') || p.get('expectedFrom')
  const mail = p.get('mail')
  const states = [...list(p.get('state')).filter((s): s is OrderState => s in STATE_WORDS), ...(status.length === 1 && OLD_STATE[status[0]] ? [OLD_STATE[status[0]]] : [])]
  return {
    view: view ?? (filtered ? 'all' : 'to-send'), q: p.get('q') ?? p.get('search') ?? '', suppliers, warehouse: p.get('warehouse') ?? p.get('warehouseId') ?? '',
    currency: (p.get('currency') ?? p.get('currencyCode') ?? '').toUpperCase().slice(0, 3), mail: mail === 'failed' || mail === 'not_opened' || mail === 'opened' ? mail : '', states, cost: p.get('cost') === 'not_sure' ? 'not_sure' : '',
    dueFrom: day(p.get('dueFrom') ?? p.get('expectedFrom')), dueTo: day(p.get('dueTo') ?? p.get('expectedTo')), minCents: whole(p.get('minCents') ?? p.get('minValueCents')), maxCents: whole(p.get('maxCents') ?? p.get('maxValueCents')),
    sort: SORTS.includes(p.get('sort') as OrderSort) ? (p.get('sort') as OrderSort) : 'due', page: Math.max(1, Number(whole(p.get('page'))) || 1), pageSize: PAGE_SIZES.includes(Number(p.get('pageSize')) as never) ? Number(p.get('pageSize')) : START.pageSize,
  }
}
/** The filters of a state as the server and the address name them; a start value is left out. */
function entries(s: OrdersState): Array<[string, string]> {
  const all: Array<[string, string, string]> = [['q', s.q.trim(), ''], ['supplier', s.suppliers.join(','), ''], ['warehouse', s.warehouse, ''], ['currency', s.currency, ''], ['mail', s.mail, ''], ['state', s.states.join(','), ''], ['cost', s.cost, ''], ['dueFrom', s.dueFrom, ''], ['dueTo', s.dueTo, ''], ['minCents', s.minCents, ''], ['maxCents', s.maxCents, ''], ['sort', s.sort, START.sort], ['page', String(s.page), '1'], ['pageSize', String(s.pageSize), String(START.pageSize)]]
  return all.flatMap(([k, v, start]) => (v && v !== start ? [[k, v] as [string, string]] : []))
}
export function ordersQuery(s: OrdersState, current = ''): string {
  const p = new URLSearchParams([['view', s.view], ...entries(s)])
  const now = new URLSearchParams(current)
  for (const k of WINDOW_KEYS) { const v = now.get(k); if (v) p.set(k, v) }
  return p.toString()
}
export const boardUrl = (s: OrdersState) => `/api/fulfillment/purchase-orders/board?${new URLSearchParams([['view', s.view === 'repeat' ? 'to-send' : s.view], ...entries(s)])}`
export const filterCount = (s: OrdersState) => [s.q.trim(), s.suppliers.length, s.warehouse, s.currency, s.mail, s.states.length, s.cost, s.dueFrom || s.dueTo, s.minCents || s.maxCents].filter(Boolean).length
export const clearFilters = (s: OrdersState): OrdersState => ({ ...START, view: s.view, sort: s.sort, pageSize: s.pageSize })

/** The window in the address. `create=1` of the old page opens "New purchase order"; `new=<supplier>` picks the supplier. */
export function windowOf(query: string): { po: string | null; tab: PoTab; fresh: boolean; freshSupplier: string | null } {
  const p = new URLSearchParams(query)
  const tab = p.get('tab')
  const made = p.get('new')
  return { po: p.get('po') || null, tab: PO_TABS.includes(tab as PoTab) ? (tab as PoTab) : 'lines', fresh: made !== null || p.get('create') === '1', freshSupplier: made && made !== '1' ? made : null }
}
export function withPo(query: string, po: string | null, tab?: PoTab | null): string {
  const p = new URLSearchParams(query)
  for (const k of [...WINDOW_KEYS, 'create']) p.delete(k)
  if (po) { p.set('po', po); if (tab && tab !== 'lines') p.set('tab', tab) }
  return p.toString()
}
export const poHref = (id: string, tab?: PoTab) => `${PO_PAGE}?${withPo('view=all', id, tab)}`
export const MAIL_CHOICES: ReadonlyArray<{ value: MailFilter; label: string }> = [{ value: '', label: 'All' }, { value: 'failed', label: 'Not mailed' }, { value: 'not_opened', label: 'Not opened' }, { value: 'opened', label: 'Opened' }]
export const EMPTY: Record<OrdersView, [string, string]> = {
  'to-send': ['Nothing to send', 'Every order is with its supplier. New ones come from Suggestions.'], 'with-supplier': ['No order waits for a supplier', 'Orders you send stand here until they leave the supplier.'],
  late: ['Nothing is late', 'An order comes here one day after its date.'], 'on-the-way': ['Nothing is on the way', 'Orders come here when the supplier has shipped them.'],
  received: ['Nothing received yet', 'Orders come here when you count them in.'], all: ['No purchase order yet', 'Order something from Suggestions, or press New purchase order.'], repeat: ['No repeat orders', 'Open an order and choose "Repeat this order".'], trash: ['The trash is empty', 'A deleted draft stands here until you delete it for good.'],
}
