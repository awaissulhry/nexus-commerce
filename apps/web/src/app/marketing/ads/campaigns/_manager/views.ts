/**
 * Saved views of the Ad Manager: a name for an address (level, filters, columns, order, and where). They are kept with a
 * person's other saved views (`/api/saved-views`, surface `ads-manager`), so they are there on every browser. What the old
 * list kept in this browser (its filter presets, its columns) is offered beside them.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { withWhere, type WhereChoice } from '../../_where/whereModel'
import { columnsFromOld } from './columnSets'
import { START_VIEW, isRange, viewFromAddress, withView, type ManagerView } from './view'
import { serverWords } from '../../_shared/serverWords'
import { NO_LINE } from './read'

const SURFACE = 'ads-manager'
const START_KEY = 'nexus.ads.manager.start'
const OLD_PRESETS = 'h10-am-preset-lib', OLD_COLUMNS = 'h10-am-columns-v5'

export interface SavedView { id: string; name: string; query: string; /** What it shows, in a few words. */ says: string; /** From the old list, only in this browser. */ old?: true }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${getBackendUrl()}/api/saved-views${path}`, { cache: 'no-store', ...init, ...(init?.body ? { headers: { 'Content-Type': 'application/json' } } : {}) }).catch(() => { throw new Error(NO_LINE) })
  const body = (await r.json().catch(() => null)) as { error?: string } | null
  if (!r.ok) throw new Error(serverWords(body?.error, { status: r.status }))
  return body as T
}
/** The address of a view: this page's part and where. The page number is of the moment and stays out. */
export const queryOf = (v: ManagerView, where: WhereChoice): string => withWhere(withView('', { ...v, page: 1 }), where)

/** "Campaigns · 2 filters · most ACoS first". */
export function viewWords(query: string): string {
  const v = viewFromAddress(new URLSearchParams(query)), n = Object.keys(v.filters).length + Object.keys(v.ranges).length
  return [{ products: 'Products', portfolios: 'Portfolios', campaigns: 'Campaigns', groups: 'Ad groups', keywords: 'Keywords', searches: 'Searches', ads: 'Ads' }[v.level], v.q && `“${v.q}”`, n && `${n} ${n === 1 ? 'filter' : 'filters'}`, v.set !== 'money' && v.level === 'campaigns' && (v.set === 'own' ? 'own columns' : v.set), v.days && 'own dates'].filter(Boolean).join(' · ')
}

export async function listViews(): Promise<SavedView[]> {
  const { items } = await call<{ items: Array<{ id: string; name: string; filters: unknown }> }>(`?surface=${SURFACE}`)
  return items.flatMap((x) => { const q = (x.filters as { query?: unknown } | null)?.query; return typeof q === 'string' ? [{ id: x.id, name: x.name, query: q, says: viewWords(q) }] : [] })
}
export const saveView = (name: string, query: string) => call('', { method: 'POST', body: JSON.stringify({ surface: SURFACE, name: name.trim().slice(0, 80), filters: { v: 1, query } }) })
export const renameView = (id: string, name: string) => call(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name: name.trim().slice(0, 80) }) })
export const deleteView = (id: string) => call(`/${encodeURIComponent(id)}`, { method: 'DELETE' })

/** The view the page opens with, in this browser: read at once, so the first list is already the right one. */
export function startQuery(): string | null { try { return window.localStorage.getItem(START_KEY) } catch { return null } }
export function setStartQuery(query: string | null): void { try { if (query === null) window.localStorage.removeItem(START_KEY); else window.localStorage.setItem(START_KEY, query) } catch { /* private window */ } }

const STATUS: Record<string, string> = { ENABLED: 'on', PAUSED: 'paused', ARCHIVED: 'archived' }
const KIND: Record<string, string> = { SP_AUTO: 'sp_auto', SP_MANUAL: 'sp_manual', SPONSORED_BRANDS: 'sb', SPONSORED_DISPLAY: 'sd', SPONSORED_TV: 'tv' }
const RANGE: Record<string, string> = { acos: 'acos', roas: 'roas', spend: 'spend', sales: 'sales', clicks: 'clicks', ppcOrders: 'orders', orders: 'orders', cpc: 'cpc', ctr: 'ctr', cvr: 'cvr', impressions: 'views', views: 'views', dailyBudget: 'budget', budget: 'budget' }
/** One filter preset of the old list as a view. Pure. */
export function presetView(raw: unknown): { name: string; view: ManagerView } | null {
  const p = raw as { name?: unknown; statuses?: unknown; types?: unknown; portfolio?: unknown; campaigns?: unknown; ranges?: unknown; bidAutomation?: unknown; rule?: unknown } | null
  if (!p || typeof p.name !== 'string' || !p.name.trim()) return null
  const words = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : [])
  const filters: ManagerView['filters'] = {}, ranges: ManagerView['ranges'] = {}
  const put = (k: string, xs: string[]) => { if (xs.length) filters[k] = xs }
  const status = words(p.statuses).flatMap((s) => STATUS[s] ?? [])
  // "On and paused" was what the old list started with, and it is what this one shows by itself.
  if (status.length && !(status.length === 2 && status.includes('on') && status.includes('paused'))) put('status', status)
  put('kind', words(p.types).flatMap((t) => KIND[t] ?? [])); put('campaign', words(p.campaigns))
  if (typeof p.portfolio === 'string' && p.portfolio && p.portfolio !== 'all') put('portfolio', [p.portfolio])
  if (p.bidAutomation === 'on' || p.bidAutomation === 'off') put('self', [p.bidAutomation])
  if (p.rule === 'has' || p.rule === 'yes') put('rule', ['yes']); else if (p.rule === 'none' || p.rule === 'no') put('rule', ['no'])
  for (const [k, r] of Object.entries((p.ranges ?? {}) as Record<string, { min?: unknown; max?: unknown } | null>)) {
    const text = `${String(r?.min ?? '').trim().replace(',', '.')}..${String(r?.max ?? '').trim().replace(',', '.')}`
    if (RANGE[k] && isRange(text)) ranges[RANGE[k]!] = text
  }
  return { name: p.name.trim(), view: { ...START_VIEW, level: 'campaigns', filters, ranges } }
}
/** What this browser still holds of the old list. */
export function oldViews(): SavedView[] {
  const read = (key: string): unknown => { try { return JSON.parse(window.localStorage.getItem(key) ?? 'null') } catch { return null } }
  const presets = read(OLD_PRESETS), cols = columnsFromOld(read(OLD_COLUMNS))
  const asView = (id: string, name: string, view: ManagerView): SavedView => { const query = withView('', view); return { id, name, query, says: viewWords(query), old: true } }
  return [
    ...(Array.isArray(presets) ? presets.flatMap((p, i) => { const v = presetView(p); return v ? [asView(`old:${i}`, v.name, v.view)] : [] }) : []),
    ...(cols ? [asView('old:columns', 'My columns from before', { ...START_VIEW, level: 'campaigns', set: 'own', cols })] : []),
  ]
}
