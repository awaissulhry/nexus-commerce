/**
 * ISR v2 IN-15 — the old Inbound page's saved views become Arrivals views, once (lead ruling 507).
 *
 * The 12-09 InboundWorkspace saved named views on surface `inbound` (H.10b) as `{ type, status, delayed, search, sortBy,
 * sortDir }`. Arrivals saves on surface `inbound-arrivals` as a grid view `{ v: 1, gridState, page }` whose `page` is the
 * Arrivals state. On the first visit to Arrivals the page reads the old views and writes one new view per old one; the
 * old rows are never deleted or changed. "Done" is a flag in this browser, and an old view whose name already is an
 * Arrivals view is never written again, so a second browser does not make copies either.
 *
 *   status     one status whose stage holds only it (IN_TRANSIT) → that stage; any other status, or "Open" → All stages
 *              with the Status chip on it (I05), so the view lists exactly what it listed before
 *   type       → the Type chip;  delayed=true → Late;  search → q
 *   sortBy/sortDir  expectedAt asc → ETA, createdAt desc → Newest, updatedAt desc → Updated; anything else → ETA
 *
 * Framework-free (no React): the tests import it in Node.
 */
import {
  DEFAULT_ARRIVALS_PARAMS, INBOUND_TYPES, OPEN_GROUP, arrivalsStatuses, parseArrivalsParams, stageOfStatuses,
  type ArrivalsParams, type ArrivalsSort,
} from '../_lib/inboundParams'

export const OLD_VIEWS_SURFACE = 'inbound'
/** localStorage: set once the old views were read and written; the conversion never runs again in this browser. */
export const OLD_VIEWS_DONE_KEY = 'nexus:inbound-arrivals:old-views:v1'

/** What an Arrivals view remembers (ArrivalsClient's `getPageState`). */
export type ArrivalsViewState = Pick<ArrivalsParams, 'stage' | 'statuses' | 'sort' | 'late' | 'q' | 'warehouse' | 'supplier' | 'eta' | 'type' | 'pageSize'>

/** A row of GET /api/saved-views (only the fields read here). */
export interface ListedView {
  id: string
  name: string
  filters?: unknown
  isDefault?: boolean
  owned?: boolean
  legacyShared?: boolean
}

/** One Arrivals view to write: the old view's name, its default flag (when free), and the grid-view payload. */
export interface ConvertedView {
  from: string
  name: string
  isDefault: boolean
  payload: { v: 1; gridState: Record<string, never>; page: ArrivalsViewState }
}

const OLD_SORT: Record<string, ArrivalsSort> = { 'expectedAt:asc': 'eta', 'createdAt:desc': 'newest', 'updatedAt:desc': 'updated' }

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The Arrivals state an old view's filters stand for. Unknown or broken filters → the plain Arrivals state. */
export function arrivalsViewOfOld(filters: unknown): ArrivalsViewState {
  const f = (filters && typeof filters === 'object' && !Array.isArray(filters) ? filters : {}) as Record<string, unknown>
  const q = new URLSearchParams()
  const type = text(f.type).toUpperCase()
  if ((INBOUND_TYPES as readonly string[]).includes(type)) q.set('type', type)
  if (text(f.delayed) === 'true' || f.delayed === true) q.set('late', '1')
  if (text(f.search)) q.set('q', text(f.search))
  const status = text(f.status).toUpperCase()
  if (status) {
    const stage = stageOfStatuses(status)
    const exact = stage !== 'all' && arrivalsStatuses(stage).length === 1 && arrivalsStatuses(stage)[0] === status
    if (exact) q.set('stage', stage)
    else { q.set('stage', 'all'); q.set('status', status === OPEN_GROUP ? OPEN_GROUP : status) }
  }
  const sortDir = text(f.sortDir).toLowerCase() || 'desc'
  const sort = OLD_SORT[`${text(f.sortBy)}:${sortDir}`] ?? DEFAULT_ARRIVALS_PARAMS.sort
  if (sort !== DEFAULT_ARRIVALS_PARAMS.sort) q.set('sort', sort)
  const { stage, statuses, sort: picked, late, q: words, warehouse, supplier, eta, type: types, pageSize } = parseArrivalsParams(q)
  return { stage, statuses, sort: picked, late, q: words, warehouse, supplier, eta, type: types, pageSize }
}

/**
 * The Arrivals views to write for the old ones: only the person's own old views (not a shared template), none whose name
 * is already an Arrivals view, each name once. The old default becomes the Arrivals default only when Arrivals has none.
 */
export function oldViewsToConvert(oldViews: readonly ListedView[], arrivalsViews: readonly ListedView[]): ConvertedView[] {
  const taken = new Set(arrivalsViews.map(v => v.name.trim().toLowerCase()))
  let defaultFree = !arrivalsViews.some(v => v.isDefault)
  const out: ConvertedView[] = []
  for (const view of oldViews) {
    const name = text(view.name)
    if (!name || view.owned === false || view.legacyShared) continue
    if (taken.has(name.toLowerCase())) continue
    taken.add(name.toLowerCase())
    const isDefault = !!view.isDefault && defaultFree
    if (isDefault) defaultFree = false
    out.push({ from: view.id, name, isDefault, payload: { v: 1, gridState: {}, page: arrivalsViewOfOld(view.filters) } })
  }
  return out
}
