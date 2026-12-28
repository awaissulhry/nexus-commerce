/**
 * ISR v2 ST-13 — the Stock sync address (P2 §3b), as pure functions. No React, no Next: the tests import it in Node.
 *
 *   /fulfillment/stock/sync-control?tab=overview|routes|push|drift|history
 *     &view=products|listings          the grid's view (Products is the default)
 *     &q=  &channel=  &market=  &mode=  &lane=  &family=  &drift=1   the grid's filters (lists comma-separated)
 *     &page=  &pageSize=               the grid's page (25 · 50 · 100 · 200 · 500; History: 50 · 100 · 200)
 *     &scope=  &field=                 History (ST-14, S18): the audit's Scope (LISTING · MEMBERSHIP · LOCATION · POLICY)
 *                                      and Field filters, both server side
 *     &actor=  &from=  &to=  &hq=      History: who (as stored, comma-separated), the days (YYYY-MM-DD, both in) and its own
 *                                      search (`q` is the listings' search: it finds product names, History does not), all server side
 *     &excel=1  &master=               the Excel round trip (ST-14, S18b), its export scoped to the filters above, or to
 *                                      one product (`master`, from the product sync page)
 *     &status=                         Push health (ST-15, S19): the push statuses shown; absent = "Needs you" (Dead,
 *                                      Failed, Clamped), `all` = every status. Channel and search are `channel` and `q`.
 *     &dstatus=  &part=  &healthy=1    Drift (ST-15, S19b): the channel reports' status (Open by default), the section
 *                                      the Drift tabs point at (channel · pool · upload), pool drift's healthy rows too
 *     &productId=                      Drift (ST-19): the channel reports of one product only (the product page's drift
 *                                      chip and the old `/channel-drift?productId=` link land here), a removable chip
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

/** Push health and Drift: the shared four (the boards' "25 · 50 · 100 · 200"). */
export const AREA_PAGE_SIZES = [25, 50, 100, 200] as const

/** History's sizes (the old history page's 50 / 100 / 200). */
export const HISTORY_PAGE_SIZES = [50, 100, 200] as const

/** The audit's scopes (GET /sync-control/audit?scope=). */
export const HISTORY_SCOPES = ['LISTING', 'MEMBERSHIP', 'LOCATION', 'POLICY'] as const
export type HistoryScope = (typeof HISTORY_SCOPES)[number]

/** Push health (S19): the control tower's statuses, worst first. */
export const PUSH_STATUSES = ['DEAD', 'FAILED', 'CLAMPED', 'PENDING', 'IN_SYNC', 'UNKNOWN'] as const
export type PushStatus = (typeof PUSH_STATUSES)[number]
/** "Needs you": the default of Push health. */
export const NEEDS_YOU: readonly PushStatus[] = ['DEAD', 'FAILED', 'CLAMPED']

/** Drift (S19b): the channel reports' status filter (the old page's chips; Open = Pending + Review needed). */
export const DRIFT_STATUSES = ['OPEN', 'REVIEW_NEEDED', 'PENDING', 'AUTO_APPLIED', 'APPLIED', 'IGNORED', 'ALL'] as const
export type DriftStatus = (typeof DRIFT_STATUSES)[number]
/** Drift (S19b): the three sections. */
export const DRIFT_PARTS = ['channel', 'pool', 'upload'] as const
export type DriftPart = (typeof DRIFT_PARTS)[number]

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
  /** History: one audit scope, or '' for every scope. */
  scope: HistoryScope | ''
  /** History: one audit field (`pinnedUntil`, `syncRoutes` …), or ''. */
  field: string
  /** History: who made the change, as stored (an e-mail, `excel:<e-mail>`, `system:…`). */
  actors: string[]
  /** History: the days, YYYY-MM-DD, both inclusive; '' = open. */
  from: string
  to: string
  /** History: its search (the target or the reason contains it). */
  hq: string
  /** The Excel round trip is open (S18b). */
  excel: boolean
  /** The Excel round trip's export is one product's (its master id), or ''. */
  master: string
  /** Push health: the statuses shown (empty = every status). */
  pushStatus: PushStatus[]
  /** Drift: the channel reports' status. */
  driftStatus: DriftStatus
  /** Drift: the section the Drift tabs point at. */
  part: DriftPart
  /** Drift: pool drift lists the healthy rows too. */
  healthy: boolean
  /** Drift: the channel reports of this product only (its id), or ''. */
  productId: string
}

export const DEFAULT_SYNC_PARAMS: SyncParams = {
  tab: 'overview', view: 'products', q: '', channels: [], markets: [], modes: [], lanes: [], family: '', drift: false,
  page: 1, pageSize: DEFAULT_SYNC_PAGE_SIZE, scope: '', field: '', actors: [], from: '', to: '', hq: '', excel: false, master: '',
  pushStatus: [...NEEDS_YOU], driftStatus: 'OPEN', part: 'channel', healthy: false, productId: '',
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v) => b.includes(v))

const MODES = ['FOLLOW', 'PINNED', 'PAUSED', 'PAUSED_POLICY', 'UNCOUNTED', 'FBA', 'EXCLUDED', 'CLOSED']

function list(value: string | null, allowed?: readonly string[]): string[] {
  const out = (value ?? '').split(',').map((v) => v.trim().toUpperCase()).filter(Boolean)
  return [...new Set(allowed ? out.filter((v) => allowed.includes(v)) : out)]
}

function positive(value: string | null, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
/** A day of the calendar, or '' (31 February is none). */
const day = (value: string | null): string => {
  const t = (value ?? '').trim()
  return DAY.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t ? t : ''
}

export function parseSyncParams(search: SearchInput): SyncParams {
  const p = toParams(search)
  const rawTab = (p.get('tab') ?? '').trim().toLowerCase()
  const legacyListings = rawTab === 'listings'
  const tab = (SYNC_TABS as readonly string[]).includes(rawTab) ? (rawTab as SyncTab) : 'overview'
  const rawView = (p.get('view') ?? '').trim().toLowerCase()
  const view: SyncView = legacyListings || rawView === 'listings' ? 'listings' : 'products'
  const size = positive(p.get('pageSize'), DEFAULT_SYNC_PAGE_SIZE)
  const sizes: readonly number[] = tab === 'history' ? HISTORY_PAGE_SIZES : tab === 'push' || tab === 'drift' ? AREA_PAGE_SIZES : SYNC_PAGE_SIZES
  const scope = (p.get('scope') ?? '').trim().toUpperCase()
  const rawStatus = p.get('status')
  const dstatus = (p.get('dstatus') ?? '').trim().toUpperCase()
  const part = (p.get('part') ?? '').trim().toLowerCase()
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
    pageSize: sizes.includes(size) ? size : DEFAULT_SYNC_PAGE_SIZE,
    scope: (HISTORY_SCOPES as readonly string[]).includes(scope) ? (scope as HistoryScope) : '',
    field: (p.get('field') ?? '').trim().replace(/[^A-Za-z]/g, ''),
    actors: [...new Set((p.get('actor') ?? '').split(',').map((v) => v.trim()).filter(Boolean))],
    from: day(p.get('from')),
    to: day(p.get('to')),
    hq: (p.get('hq') ?? '').trim(),
    excel: p.get('excel') === '1',
    master: (p.get('master') ?? '').trim(),
    pushStatus: rawStatus == null || rawStatus.trim() === '' ? [...NEEDS_YOU]
      : rawStatus.trim().toLowerCase() === 'all' ? [] : list(rawStatus, PUSH_STATUSES) as PushStatus[],
    driftStatus: (DRIFT_STATUSES as readonly string[]).includes(dstatus) ? (dstatus as DriftStatus) : 'OPEN',
    part: (DRIFT_PARTS as readonly string[]).includes(part) ? (part as DriftPart) : 'channel',
    healthy: p.get('healthy') === '1',
    productId: (p.get('productId') ?? '').trim(),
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
  if (s.scope) p.set('scope', s.scope)
  if (s.field) p.set('field', s.field)
  if (s.actors.length) p.set('actor', s.actors.join(','))
  if (s.from) p.set('from', s.from)
  if (s.to) p.set('to', s.to)
  if (s.hq) p.set('hq', s.hq)
  if (s.excel) p.set('excel', '1')
  if (s.master) p.set('master', s.master)
  if (!sameList(s.pushStatus, NEEDS_YOU)) p.set('status', s.pushStatus.length ? s.pushStatus.join(',') : 'all')
  if (s.driftStatus !== 'OPEN') p.set('dstatus', s.driftStatus)
  if (s.part !== 'channel') p.set('part', s.part)
  if (s.healthy) p.set('healthy', '1')
  if (s.productId) p.set('productId', s.productId)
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
