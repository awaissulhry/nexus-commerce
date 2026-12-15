/**
 * ISR v2 ST-13 — the Stock sync address (P2 §3b), as pure functions. No React, no Next: the tests import it in Node.
 *
 *   /fulfillment/stock/sync-control?tab=overview|routes|push|drift|history
 *     &view=products|listings          the grid's view (Products is the default)
 *     &q=  &channel=  &market=  &mode=  &lane=  &family=  &drift=1   the grid's filters (lists comma-separated)
 *     &page=  &pageSize=               the grid's page (25 · 50 · 100 · 200 · 500)
 *
 * Defaults are left out, so a plain visit stays `/fulfillment/stock/sync-control`. `?tab=listings` (P2 §3b lists it as a
 * tab) reads as the Overview tab in the Listings view.
 */
import { toParams, type SearchInput } from '../../_area/window/windowParam'

export const SYNC_TABS = ['overview', 'routes', 'push', 'drift', 'history'] as const
export type SyncTab = (typeof SYNC_TABS)[number]

export const SYNC_VIEWS = ['products', 'listings'] as const
export type SyncView = (typeof SYNC_VIEWS)[number]

export const SYNC_LANES = ['LISTING', 'SHARED'] as const
export type SyncLane = (typeof SYNC_LANES)[number]

/** The footer's sizes: the shared four and 500 (lead ruling L1: Sync control also offers 500 rows). */
export const SYNC_PAGE_SIZES = [25, 50, 100, 200, 500] as const
export const DEFAULT_SYNC_PAGE_SIZE = 50

export interface SyncParams {
  tab: SyncTab
  view: SyncView
  q: string
  channels: string[]
  markets: string[]
  modes: string[]
  lanes: SyncLane[]
  family: string
  drift: boolean
  page: number
  pageSize: number
}

export const DEFAULT_SYNC_PARAMS: SyncParams = {
  tab: 'overview', view: 'products', q: '', channels: [], markets: [], modes: [], lanes: [], family: '', drift: false,
  page: 1, pageSize: DEFAULT_SYNC_PAGE_SIZE,
}

const MODES = ['FOLLOW', 'PINNED', 'PAUSED', 'PAUSED_POLICY', 'UNCOUNTED', 'FBA', 'EXCLUDED', 'CLOSED']

function list(value: string | null, allowed?: readonly string[]): string[] {
  const out = (value ?? '').split(',').map((v) => v.trim().toUpperCase()).filter(Boolean)
  return [...new Set(allowed ? out.filter((v) => allowed.includes(v)) : out)]
}

function positive(value: string | null, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function parseSyncParams(search: SearchInput): SyncParams {
  const p = toParams(search)
  const rawTab = (p.get('tab') ?? '').trim().toLowerCase()
  const legacyListings = rawTab === 'listings'
  const tab = (SYNC_TABS as readonly string[]).includes(rawTab) ? (rawTab as SyncTab) : 'overview'
  const rawView = (p.get('view') ?? '').trim().toLowerCase()
  const view: SyncView = legacyListings || rawView === 'listings' ? 'listings' : 'products'
  const size = positive(p.get('pageSize'), DEFAULT_SYNC_PAGE_SIZE)
  return {
    tab,
    view,
    q: (p.get('q') ?? '').trim(),
    channels: list(p.get('channel')),
    markets: list(p.get('market')),
    modes: list(p.get('mode'), MODES),
    lanes: list(p.get('lane'), SYNC_LANES) as SyncLane[],
    family: (p.get('family') ?? '').trim(),
    drift: p.get('drift') === '1' || p.get('drift') === 'true',
    page: positive(p.get('page'), 1),
    pageSize: (SYNC_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_SYNC_PAGE_SIZE,
  }
}

/** Back to a query string (no `?`). Defaults are left out. */
export function serializeSyncParams(s: SyncParams): string {
  const p = new URLSearchParams()
  if (s.tab !== 'overview') p.set('tab', s.tab)
  if (s.view !== 'products') p.set('view', s.view)
  if (s.q) p.set('q', s.q)
  if (s.channels.length) p.set('channel', s.channels.join(','))
  if (s.markets.length) p.set('market', s.markets.join(','))
  if (s.modes.length) p.set('mode', s.modes.join(','))
  if (s.lanes.length) p.set('lane', s.lanes.join(','))
  if (s.family) p.set('family', s.family)
  if (s.drift) p.set('drift', '1')
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== DEFAULT_SYNC_PAGE_SIZE) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

/** How many filters are on (the search counts as one): the Clear button and "Filters (n)" on a phone. */
export function syncFiltersOn(s: SyncParams): number {
  return s.channels.length + s.markets.length + s.modes.length + s.lanes.length + (s.family ? 1 : 0) + (s.q ? 1 : 0) + (s.drift ? 1 : 0)
}

/** Clear: every filter and the search off, back to page 1; the tab and the view stay. */
export function clearedSyncFilters(s: SyncParams): SyncParams {
  return { ...DEFAULT_SYNC_PARAMS, tab: s.tab, view: s.view, pageSize: s.pageSize }
}

/** The filters the server narrows a product action with (`scope`), and the server's own filter query. */
export function serverFilterQuery(s: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'q' | 'drift'>): URLSearchParams {
  const p = new URLSearchParams()
  if (s.channels.length) p.set('channel', s.channels.join(','))
  if (s.markets.length) p.set('market', s.markets.join(','))
  if (s.modes.length) p.set('mode', s.modes.join(','))
  if (s.q) p.set('q', s.q)
  if (s.drift) p.set('drift', '1')
  return p
}

/** A product action's scope: exactly the filters the Products view shows (the server narrows with the same predicate). */
export function productScope(s: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'drift'>) {
  return { channels: s.channels, markets: s.markets, modes: s.modes, drift: s.drift }
}

/** The scope narrows a product action (any of channel, market, mode, drift). */
export function hasProductScope(s: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'drift'>): boolean {
  return s.channels.length > 0 || s.markets.length > 0 || s.modes.length > 0 || s.drift
}
