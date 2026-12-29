/** Suppliers — what the page's address holds, and the keys of the old pages (By supplier, Suppliers, Development). Pure. */
export type SuppliersView = 'order' | 'all' | 'made' | 'new'
export const SUPPLIER_TABS = ['products', 'details', 'messages', 'follow', 'orders', 'score'] as const
export type SupplierTab = (typeof SUPPLIER_TABS)[number]
export const PROJECT_TABS = ['overview', 'spec', 'sourcing', 'files', 'compliance', 'pack'] as const
export type ProjectTab = (typeof PROJECT_TABS)[number]
export type SupplierSort = 'spend' | 'open' | 'late' | 'follow' | 'name'
export const SUPPLIER_SORTS: ReadonlyArray<{ value: SupplierSort; label: string; short: string }> = [{ value: 'spend', label: 'Highest spend first', short: 'Spend ↓' }, { value: 'open', label: 'Most open orders first', short: 'Open orders' }, { value: 'late', label: 'Most late first', short: 'Late first' }, { value: 'follow', label: 'Next follow-up first', short: 'Follow-up' }, { value: 'name', label: 'Name, A to Z', short: 'Name' }]
export interface SuppliersState { view: SuppliersView; q: string; country: string[]; state: '' | 'active' | 'new' | 'paused'; sort: SupplierSort }
export const START: SuppliersState = { view: 'order', q: '', country: [], state: '', sort: 'spend' }
export const SUPPLIERS_PAGE = '/fulfillment/replenishment/suppliers'

const VIEWS: Record<string, SuppliersView> = { order: 'order', all: 'all', made: 'made', new: 'new', suppliers: 'order', 'in-house': 'made' }
const WINDOW_KEYS = ['id', 'project', 'tab', 'sku'] as const
const list = (v: string | null) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : [])

export function parseSuppliers(query: string): SuppliersState {
  const p = new URLSearchParams(query)
  const state = p.get('state')
  return {
    view: VIEWS[p.get('view') ?? ''] ?? (p.get('project') ? 'new' : p.get('q') ? 'all' : 'order'), q: p.get('q') ?? '', country: list(p.get('country')),
    state: state === 'active' || state === 'new' || state === 'paused' ? state : '', sort: SUPPLIER_SORTS.some((s) => s.value === p.get('sort')) ? (p.get('sort') as SupplierSort) : 'spend',
  }
}
export function suppliersQuery(s: SuppliersState, current = ''): string {
  const p = new URLSearchParams([['view', s.view]])
  if (s.q.trim()) p.set('q', s.q.trim())
  if (s.country.length) p.set('country', s.country.join(','))
  if (s.state) p.set('state', s.state)
  if (s.sort !== 'spend') p.set('sort', s.sort)
  const now = new URLSearchParams(current)
  for (const k of WINDOW_KEYS) { const v = now.get(k); if (v) p.set(k, v) }
  return p.toString()
}
/** The window in the address: `?id=<supplier>`, `?project=<id>`. The old By supplier page named the open supplier `supplier`. */
export function supplierWindowOf(query: string): { id: string | null; project: string | null; tab: string | null } {
  const p = new URLSearchParams(query)
  const project = p.get('project') || null
  return { id: project ? null : p.get('id') || p.get('supplier') || null, project, tab: p.get('tab') }
}
export function withSupplier(query: string, open: { id?: string | null; project?: string | null; tab?: string | null }): string {
  const p = new URLSearchParams(query)
  for (const k of [...WINDOW_KEYS, 'supplier']) if (k !== 'sku') p.delete(k)
  if (open.project) p.set('project', open.project)
  else if (open.id) p.set('id', open.id)
  if ((open.project || open.id) && open.tab) p.set('tab', open.tab)
  return p.toString()
}
export const supplierHref = (id: string, tab?: SupplierTab) => `${SUPPLIERS_PAGE}?${withSupplier('view=all', { id, tab })}`
export const projectHref = (id: string, tab?: ProjectTab) => `${SUPPLIERS_PAGE}?${withSupplier('view=new', { project: id, tab })}`
export const EMPTY: Record<SuppliersView, [string, string]> = {
  order: ['Nothing to order', 'Every product you buy has enough stock, here and on the way.'], all: ['No supplier yet', 'Press New supplier to add the first one.'], made: ['Nothing to make', 'No product you make yourself needs stock now.'], new: ['No new products', 'Press New product idea to start one.'],
}
