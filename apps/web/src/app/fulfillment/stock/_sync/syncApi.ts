/**
 * ISR v2 ST-13 — every route the Stock sync page calls, in one file (route strings live only in `*Api.ts`).
 *
 * The writes are the old page's (POST /api/stock/sync-control/actions, /policies, /location-routes): the API keys none
 * of them (no COMMAND_SCOPES entry), so they are sent as the old page sent them. Reads go through `usePolledList`
 * (it adds the backend URL to an `/api/…` path).
 */
import { getBackendUrl } from '@/lib/backend-url'
import type { AuditPage, AuditRow } from './syncHistoryModel'
import type { ListingsPage, Row } from './syncModel'
import type { SyncParams } from './syncParams'

export const SYNC_OVERVIEW_URL = '/api/stock/sync-control/overview'
export const STOCK_NAV_COUNTS_URL = '/api/stock/nav-counts'
/** ST-14 — the business's accounts (a policy may name one). */
export const CONNECTIONS_URL = '/api/connections?all=true'
/** ST-14 — Shopify's own locations and their units (the mirror: read only, never added). */
export const SHOPIFY_LOCATIONS_URL = '/api/stock/shopify-locations'
/** ST-14 — the shared pool grants (this business lends or borrows stock). */
export const POOL_GRANTS_URL = '/api/stock-pool/grants'

/** History's filters; every one is the server's, because the list is paged there. */
export type AuditFilters = Pick<SyncParams, 'scope' | 'field' | 'actors' | 'from' | 'to' | 'hq'>
function auditFilters(q: AuditFilters): URLSearchParams {
  const p = new URLSearchParams()
  if (q.scope) p.set('scope', q.scope)
  if (q.field) p.set('field', q.field)
  if (q.actors.length) p.set('actor', q.actors.join(','))
  if (q.from) p.set('from', q.from)
  if (q.to) p.set('to', q.to)
  if (q.hq) p.set('q', q.hq)
  return p
}

/** ST-14 (S18) — History: one page of the audit. */
export function auditUrl(q: AuditFilters, page: number, pageSize: number): string {
  const p = auditFilters(q)
  p.set('page', String(page))
  p.set('pageSize', String(pageSize))
  return `/api/stock/sync-control/audit?${p.toString()}`
}

/** Who made changes, and the changes of each of the last 14 days for the same filters (the picked days left out). */
export const auditFacetsUrl = (q: AuditFilters): string => `/api/stock/sync-control/audit/facets?${auditFilters({ ...q, from: '', to: '' }).toString()}`

/** The most changes one file holds. */
export const AUDIT_FILE_MAX = 10_000
export const AUDIT_FILE_FULL = 'More than 10,000 changes are too many for one file. Filter first, by day for example.'
/** Every change the filters match, newest first, for the file. Throws the server's words. A change that comes while it reads moves the pages: each one once. */
export async function readAuditRows(q: AuditFilters): Promise<AuditRow[]> {
  const rows = new Map<string, AuditRow>()
  for (let page = 1; page <= AUDIT_FILE_MAX / READ_PAGE; page++) {
    const res = await fetch(`${API}${auditUrl(q, page, READ_PAGE)}`, { credentials: 'include', cache: 'no-store' })
    const body = (await res.json().catch(() => null)) as (AuditPage & { error?: string }) | null
    if (!res.ok || !body) throw new Error(body?.error ?? `Nexus answered ${res.status}.`)
    if (body.total > AUDIT_FILE_MAX) throw new Error(AUDIT_FILE_FULL)
    for (const r of body.rows) rows.set(r.id, r)
    if (page * READ_PAGE >= body.total) break
  }
  return [...rows.values()]
}

/** ST-14 (S17) — one product's listings (`family` narrows to one parent listing on the server). */
export function productUrl(masterId: string, family: string | null): string {
  return `/api/stock/sync-control/products?masterId=${encodeURIComponent(masterId)}${family ? `&family=${encodeURIComponent(family)}` : ''}`
}

/** The Products view's read: the server filters, groups and pages (the same predicate a product action narrows with). */
export function productsUrl(filters: URLSearchParams, page: number, pageSize: number): string {
  const p = new URLSearchParams(filters)
  p.set('page', String(page))
  p.set('pageSize', String(pageSize))
  return `/api/stock/sync-control/products?${p.toString()}`
}

/** Pages the sync tabs link to (the product sync page, Shopify locations, Sharing, the Matrix, the product editor). The
 * history is a tab of the sync page (`?tab=history`, SyncScreen's tabHref), not a page of its own. */
export const OLD_PAGES = {
  product: (masterId: string) => `/fulfillment/stock/sync-control/product/${encodeURIComponent(masterId)}`,
  syncControl: '/fulfillment/stock/sync-control',
  shopifyLocations: '/fulfillment/stock/shopify-locations',
  sharing: '/settings/sharing',
  matrix: (masterId: string) => `/products/${encodeURIComponent(masterId)}/edit?tab=matrix`,
  productEditor: (masterId: string) => `/products/${encodeURIComponent(masterId)}/edit`,
  listings: '/listings',
  productSheet: '/products',
} as const

const API = getBackendUrl()
const READ_PAGE = 500
const READ_PAGES_MAX = 40

/**
 * Every row of the business (listings + shared variants), read 500 at a time. The channel cards, the held banners, the
 * Drift count and the Listings view (with Lane, which the server cannot filter) are drawn from it. `signal` aborts a read
 * a newer one replaced.
 */
export async function readAllRows(signal?: AbortSignal): Promise<{ rows: Row[]; total: number }> {
  const rows: Row[] = []
  let total = 0
  for (let page = 1; page <= READ_PAGES_MAX; page++) {
    const res = await fetch(`${API}/api/stock/sync-control/listings?page=${page}&pageSize=${READ_PAGE}`, { credentials: 'include', signal })
    const body = (await res.json().catch(() => null)) as (ListingsPage & { error?: string }) | null
    if (!res.ok || !body) throw new Error(body?.error ?? `The stock sync rows did not answer (HTTP ${res.status}).`)
    total = body.total
    rows.push(...body.rows)
    if (rows.length >= total || body.rows.length === 0) break
  }
  return { rows, total }
}

export interface PostAnswer { status: number; body: unknown }

async function post(path: string, body: unknown): Promise<PostAnswer> {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

/** POST /api/stock/sync-control/actions — Follow, Pin, Zero & Pin, Hold, Release, Exclude, Include, Buffer. */
export const postSyncAction = (body: Record<string, unknown>) => post('/api/stock/sync-control/actions', body)

/** POST /api/stock/sync-control/policies — a channel/market hold or new-listing default. */
export const postSyncPolicy = (body: { channel: string; marketplace: string; channelConnectionId?: string | null; pushesPaused?: boolean; newListingDefaultMode?: 'FOLLOW' | 'PAUSED'; reason?: string }) =>
  post('/api/stock/sync-control/policies', body)

/** POST /api/stock/sync-control/location-routes — which channels/markets a warehouse feeds. */
export const postLocationRoutes = (body: { code: string; syncRoutes: string[] }) => post('/api/stock/sync-control/location-routes', body)

// ── ST-14 (S18b) — the Excel round trip ──

/** GET /sync-control/export — the 2-sheet workbook (Listings + Routes), scoped by `query` (no `?`). */
export async function downloadWorkbook(query: string, fileName: string): Promise<void> {
  const res = await fetch(`${API}/api/stock/sync-control/export${query ? `?${query}` : ''}`, { credentials: 'include' })
  if (!res.ok) throw new Error(`The workbook did not come (HTTP ${res.status}).`)
  const blob = await res.blob()
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(href)
}

/** POST /sync-control/import/preview — the file's changes and skips, with the preview's id and time (SK-3). */
export async function previewWorkbook(file: File): Promise<PostAnswer> {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch(`${API}/api/stock/sync-control/import/preview`, { method: 'POST', credentials: 'include', body: fd })
  return { status: res.status, body: await res.json().catch(() => null) }
}

/** POST /sync-control/import/apply — the preview (id, time, its changes), never the file: exactly those rows (SK-3). */
export const applyPreview = (body: { previewId: string; madeAt: string; changes: unknown[] }) => post('/api/stock/sync-control/import/apply', body)
