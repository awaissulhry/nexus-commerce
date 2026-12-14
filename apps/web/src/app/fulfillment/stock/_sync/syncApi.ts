/**
 * ISR v2 ST-13 — every route the Stock sync page calls, in one file (route strings live only in `*Api.ts`).
 *
 * The writes are the old page's (POST /api/stock/sync-control/actions, /policies, /location-routes): the API keys none
 * of them (no COMMAND_SCOPES entry), so they are sent as the old page sent them. Reads go through `usePolledList`
 * (it adds the backend URL to an `/api/…` path).
 */
import { getBackendUrl } from '@/lib/backend-url'
import type { ListingsPage, Row } from './syncModel'

export const SYNC_OVERVIEW_URL = '/api/stock/sync-control/overview'
export const STOCK_NAV_COUNTS_URL = '/api/stock/nav-counts'

/** The Products view's read: the server filters, groups and pages (the same predicate a product action narrows with). */
export function productsUrl(filters: URLSearchParams, page: number, pageSize: number): string {
  const p = new URLSearchParams(filters)
  p.set('page', String(page))
  p.set('pageSize', String(pageSize))
  return `/api/stock/sync-control/products?${p.toString()}`
}

/** The Excel export's query (the old SyncExcelBar takes it without `?`). */
export const exportQueryOf = (filters: URLSearchParams): string => filters.toString()

/** The old pages that hold the tabs not rebuilt yet (ST-14, ST-15). */
export const OLD_PAGES = {
  history: '/fulfillment/stock/sync-control/history',
  pushHealth: '/fulfillment/stock/control-tower',
  channelDrift: '/fulfillment/stock/channel-drift',
  poolDrift: '/fulfillment/stock/pool-drift',
  product: (masterId: string) => `/fulfillment/stock/sync-control/product/${encodeURIComponent(masterId)}`,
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
export const postSyncPolicy = (body: { channel: string; marketplace: string; channelConnectionId?: string | null; pushesPaused?: boolean; newListingDefaultMode?: 'FOLLOW' | 'PAUSED' }) =>
  post('/api/stock/sync-control/policies', body)

/** POST /api/stock/sync-control/location-routes — which channels/markets a warehouse feeds. */
export const postLocationRoutes = (body: { code: string; syncRoutes: string[] }) => post('/api/stock/sync-control/location-routes', body)
