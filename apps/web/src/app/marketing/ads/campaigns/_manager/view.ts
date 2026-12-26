/**
 * What the Ad Manager shows, as one small object: the level, the words, the filters, the columns, the order and the page.
 * It lives in the address, so a link, "Back" and a saved view all bring the same thing back. Pure (`manager.vitest.test.ts`).
 *
 *   ?level=campaigns&set=money&q=boots&status=on,paused&spend=10..50&sort=acos&dir=desc&page=2&size=100&from=…&to=…&graph=1
 *
 * Where (channels, markets) is not here: the bar "Where" keeps its own part of the address (`_where/whereModel.ts`).
 */
import { ADS_MANAGER_PAGE_SIZES, ADS_MANAGER_SORTS, type AdsManagerLevel, type AdsManagerSort } from '@nexus/shared/ads-manager'
import { ALL_COLUMNS, SETS, setsAsked, type SetId } from './columnSets'
import { LEVELS, START_SORT, filtersOf } from './levels'

export interface Days { from: string; to: string }
export interface ManagerView {
  level: AdsManagerLevel
  set: SetId | 'own'
  /** The columns of `set: 'own'`, in order; on every level a person may choose. */
  cols: string[] | null
  q: string
  filters: Record<string, string[]>
  /** "10..50", "10..", "..50" */
  ranges: Record<string, string>
  sort: AdsManagerSort
  dir: 'asc' | 'desc'
  page: number
  size: number
  /** null: the last 30 finished days. */
  days: Days | null
  graph: boolean
}

export const START_VIEW: ManagerView = { level: 'products', set: 'money', cols: null, q: '', filters: {}, ranges: {}, ...START_SORT, page: 1, size: 50, days: null, graph: false }

/** Every word of the address this page owns. All others (where, open windows) stay as they are. */
export const VIEW_PARAMS = ['level', 'set', 'cols', 'q', 'sort', 'dir', 'page', 'size', 'from', 'to', 'graph'] as const
const FILTER_KEYS = [...new Set(LEVELS.flatMap((l) => filtersOf(l).map((f) => f.key as string)))]

const list = (s: string | null) => [...new Set((s ?? '').split(',').map((x) => x.trim()).filter(Boolean))]
const RANGE = /^(-?\d+(?:\.\d+)?)?\.\.(-?\d+(?:\.\d+)?)?$/
export const isRange = (s: string): boolean => { const m = RANGE.exec(s); return !!m && (m[1] != null || m[2] != null) }
export const isDay = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

/** Only what this level can filter by: a filter of keywords says nothing about portfolios. */
export function filtersFor(level: AdsManagerLevel, view: Pick<ManagerView, 'filters' | 'ranges'>): Pick<ManagerView, 'filters' | 'ranges'> {
  const picks: ManagerView['filters'] = {}, ranges: ManagerView['ranges'] = {}
  for (const f of filtersOf(level)) {
    if (f.kind === 'range') { const r = view.ranges[f.key]; if (r && isRange(r)) ranges[f.key] = r; continue }
    const known = typeof f.options === 'string' || !f.options.length ? null : new Set(f.options.map((o) => o[0]))
    const picked = (view.filters[f.key] ?? []).filter((x) => !known || known.has(x))
    if (picked.length) picks[f.key] = f.one ? picked.slice(0, 1) : picked
  }
  return { filters: picks, ranges }
}
/** How many filters are on (the words of the search count apart). */
export const filtersOn = (v: Pick<ManagerView, 'level' | 'filters' | 'ranges'>): number => { const f = filtersFor(v.level, v); return Object.keys(f.filters).length + Object.keys(f.ranges).length }

export function viewFromAddress(params: URLSearchParams): ManagerView {
  const level = params.get('level') as AdsManagerLevel, set = params.get('set'), sort = params.get('sort') as AdsManagerSort, size = Number(params.get('size')), page = Number(params.get('page'))
  const at = LEVELS.includes(level) ? level : START_VIEW.level
  const cols = list(params.get('cols')).filter((c) => (at === 'campaigns' ? ALL_COLUMNS.has(c) : /^[\w-]{1,20}$/.test(c)))
  const filters: ManagerView['filters'] = {}, ranges: ManagerView['ranges'] = {}
  for (const key of FILTER_KEYS) {
    const raw = params.get(key)
    if (!raw) continue
    if (isRange(raw)) ranges[key] = raw
    else filters[key] = list(raw)
  }
  // Links of the pages this one took over: the eBay dashboard asked for campaigns whose budget was gone with "LIMITED".
  if (filters.status) filters.status = filters.status.map((s) => (s === 'LIMITED' ? 'budget_used_up' : ({ ENABLED: 'on', RUNNING: 'on', PAUSED: 'paused', ARCHIVED: 'archived', ENDED: 'ended' } as Record<string, string>)[s] ?? s))
  const from = params.get('from'), to = params.get('to')
  return {
    level: at,
    set: cols.length ? 'own' : set && set in SETS ? (set as SetId) : START_VIEW.set, cols: cols.length ? cols : null,
    q: (params.get('q') ?? '').slice(0, 200), filters, ranges,
    sort: ADS_MANAGER_SORTS.includes(sort) ? sort : START_VIEW.sort, dir: params.get('dir') === 'asc' ? 'asc' : params.get('dir') === 'desc' ? 'desc' : sort === 'name' ? 'asc' : 'desc',
    page: Number.isInteger(page) && page > 0 ? page : 1, size: (ADS_MANAGER_PAGE_SIZES as readonly number[]).includes(size) ? size : START_VIEW.size,
    days: isDay(from) && isDay(to) && from <= to ? { from, to } : null, graph: params.get('graph') === '1',
  }
}

/** The address with this view in it; everything that is as at the start is left out, so a plain address stays plain. */
export function withView(query: string | URLSearchParams, v: ManagerView): string {
  const p = new URLSearchParams(query)
  for (const k of [...VIEW_PARAMS, ...FILTER_KEYS]) p.delete(k)
  const put = (k: string, value: string | number | null, start: string | number | null) => { if (value != null && value !== '' && value !== start) p.set(k, String(value)) }
  put('level', v.level, START_VIEW.level)
  if (v.set === 'own' && v.cols?.length) p.set('cols', v.cols.join(','))
  else put('set', v.set, START_VIEW.set)
  put('q', v.q, '')
  const f = filtersFor(v.level, v)
  for (const [k, xs] of Object.entries(f.filters)) p.set(k, xs.join(','))
  for (const [k, r] of Object.entries(f.ranges)) p.set(k, r)
  put('sort', v.sort, START_VIEW.sort)
  if (v.dir !== (v.sort === 'name' ? 'asc' : 'desc')) p.set('dir', v.dir)
  put('page', v.page, 1); put('size', v.size, START_VIEW.size)
  if (v.days) { p.set('from', v.days.from); p.set('to', v.days.to) }
  if (v.graph) p.set('graph', '1')
  return p.toString()
}

const PRODUCT_ONLY: readonly AdsManagerSort[] = ['tacos', 'profit', 'stock']
/** The order this level can give; a sort of another level falls back to the ads cost. */
export function sortFor(level: AdsManagerLevel, sort: AdsManagerSort): AdsManagerSort {
  if (level !== 'products' && PRODUCT_ONLY.includes(sort)) return 'spend'
  if (level === 'products' && ['sales', 'acos', 'roas', 'aov', 'budget', 'bid', 'status', 'market'].includes(sort)) return 'spend'
  if (level === 'searches' && ['status', 'budget', 'bid'].includes(sort)) return 'spend'
  return sort
}

/** The columns of keywords about what was sold: the server reads them only when one is on. */
const SOLD = new Set(['units', 'asp', 'sameSales', 'sameUnits', 'other', 'otherPct'])
/** The question to `GET /advertising/manager/lines`. `where` is the choice of places, as the bar gives it. */
export function linesQuery(v: ManagerView, where: Record<string, string>, o: { fresh?: boolean } = {}): URLSearchParams {
  const p = new URLSearchParams(where)
  p.set('level', v.level); p.set('page', String(v.page)); p.set('size', String(v.size))
  const sort = sortFor(v.level, v.sort)
  p.set('sort', sort); p.set('dir', sort === v.sort ? v.dir : 'desc')
  if (v.q.trim()) p.set('q', v.q.trim())
  if (v.days) { p.set('from', v.days.from); p.set('to', v.days.to) }
  const f = filtersFor(v.level, v)
  for (const [k, xs] of Object.entries(f.filters)) p.set(k, xs.join(','))
  for (const [k, r] of Object.entries(f.ranges)) p.set(k, r)
  // New buyers are counted for Brands and Display only: the set shows these campaigns.
  if (v.level === 'campaigns' && v.set === 'new' && !f.filters.kind) p.set('kind', 'sb,sd')
  if (v.level === 'campaigns') { const sets = setsAsked(v.set, v.cols); if (sets.length) p.set('sets', sets.join(',')) }
  if (v.level === 'keywords' && v.cols?.some((c) => SOLD.has(c))) p.set('sets', 'orders')
  if (o.fresh) p.set('fresh', '1')
  return p
}

/** The next view after a change: whatever is asked anew starts on the first page. */
export function nextView(v: ManagerView, change: Partial<ManagerView>): ManagerView {
  const next = { ...v, ...change }
  if (!('page' in change) && ['level', 'q', 'filters', 'ranges', 'sort', 'dir', 'size', 'days', 'set'].some((k) => k in change)) next.page = 1
  if (change.level && change.level !== v.level) { next.q = change.q ?? ''; next.sort = sortFor(change.level, change.sort ?? v.sort); if (next.sort !== v.sort && !change.dir) next.dir = 'desc'; if (!change.cols) { next.cols = null; if (next.set === 'own') next.set = START_VIEW.set } }
  if (change.set && change.set !== 'own') next.cols = null
  return next
}
export const sameView = (a: ManagerView, b: ManagerView): boolean => withView('', a) === withView('', b)
