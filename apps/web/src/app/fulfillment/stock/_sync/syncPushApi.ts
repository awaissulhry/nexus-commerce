/**
 * ISR v2 ST-15 — every route the Push health and Drift tabs call (route strings live only in `*Api.ts`).
 *
 * The routes are the old pages' (control tower, channel drift, pool drift). Push now is keyed (`listings-bulk`: one press, one
 * job); the others are not, so those writes go out as the old pages sent them. Reads that `usePolledList` takes are `/api/…` paths.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, sendCommand } from '@/lib/command-key'
import type { ControlTowerPage, DeltaAnswer } from './syncPushModel'
import type { DriftStatus } from './syncParams'
import type { PushNowJob, PushNowPlan } from './pushNowModel'

const API = getBackendUrl()
const TOWER_PAGE = 200
const TOWER_PAGES_MAX = 25

/** The dead-letter count (the old DLQ badge's read). */
export const DEAD_LETTERS_URL = '/api/outbound-queue?tab=dead&limit=1'
/** The inventory-sync diagnostics (admin): the push heal's last run. */
export const SYNC_DIAGNOSTICS_URL = '/api/admin/inventory-sync/diagnostics'
/** The outbound queue screen (dead letters), where the badge opens. */
export const OUTBOUND_QUEUE_PAGE = '/channels/activity?kind=push&state=bad'

/** Drift (S19b): the channel reports of one status (the old page's read; 500 at most). */
export const channelEventsUrl = (status: DriftStatus): string => `/api/stock/channel-events?status=${status}&limit=500`
/** Drift (S19b): pool drift; `healthy` lists the rows within their pool too. */
export const poolDriftUrl = (healthy: boolean): string => `/api/stock/pool-drift${healthy ? '?includeHealthy=1' : ''}`

/** The live alerts stream (the control tower banner's SSE). */
export const orderEventsUrl = (): string => `${API}/api/orders/events`

/** Product pages a row opens. */
export const productEbayTab = (productId: string): string => `/products/${encodeURIComponent(productId)}/edit?tab=EBAY`

/**
 * Every control tower row (the API builds them all, then pages): read 200 at a time, so the status counts, the
 * Status filter (several at once) and the Channel filter can follow the page's filters. `q` is the API's SKU filter.
 * Never from the browser's cache: after a push the grid must not show the state from before it.
 */
export async function readControlTower(q: string, signal?: AbortSignal): Promise<ControlTowerPage> {
  const out: ControlTowerPage = { rows: [], total: 0, summary: {} }
  for (let page = 1; page <= TOWER_PAGES_MAX; page++) {
    const p = new URLSearchParams({ page: String(page), pageSize: String(TOWER_PAGE) })
    if (q) p.set('filter', q)
    const res = await fetch(`${API}/api/inventory-sync/control-tower?${p.toString()}`, { credentials: 'include', cache: 'no-store', signal })
    const body = (await res.json().catch(() => null)) as (ControlTowerPage & { error?: string }) | null
    if (!res.ok || !body) throw new Error(body?.error ?? `The push status did not answer (HTTP ${res.status}).`)
    out.total = body.total
    out.summary = body.summary ?? {}
    out.rows.push(...(body.rows ?? []))
    if (out.rows.length >= body.total || (body.rows ?? []).length === 0) break
  }
  return out
}

/** GET …/control-tower/:sku/delta — what the next push would set (read only: nothing is pushed or changed). */
export async function readDelta(sku: string, channel: string, marketplace: string | null): Promise<DeltaAnswer> {
  const p = new URLSearchParams({ channel })
  if (marketplace) p.set('marketplace', marketplace)
  const res = await fetch(`${API}/api/inventory-sync/control-tower/${encodeURIComponent(sku)}/delta?${p.toString()}`, { credentials: 'include' })
  const body = (await res.json().catch(() => null)) as (DeltaAnswer & { error?: string }) | null
  if (!res.ok || !body) throw new Error(body?.error ?? `The preview did not answer (HTTP ${res.status}).`)
  return body
}

export interface WriteAnswer { status: number; body: Record<string, unknown> | null }

async function send(method: 'POST' | 'PATCH', path: string, body?: unknown): Promise<WriteAnswer> {
  const res = await fetch(`${API}${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null }
}

const answerOf = <T,>(a: WriteAnswer): T => {
  if (a.status < 200 || a.status >= 300 || !a.body) throw new Error(typeof a.body?.error === 'string' ? a.body.error : `Nexus answered ${a.status}.`)
  return a.body as T
}
const PUSH_NOW = '/api/listings/bulk-action'
/** Push now, asked first: which listing sends which stock number, and why the others do not. Changes nothing (1 000 at most). */
export const readPushNow = async (listingIds: readonly string[]) => answerOf<PushNowPlan>(await send('POST', PUSH_NOW, { action: 'resync', listingIds, dryRun: true }))
/** Push now: queues the stock number of each listing that may send, in the background. Answers the job's id. One press, one job. */
export async function postPushNow(listingIds: readonly string[]): Promise<string> {
  const { response, body } = await sendCommand<Record<string, unknown>>(new CommandKey(), `${API}${PUSH_NOW}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resync', listingIds }) })
  return answerOf<{ jobId: string }>({ status: response.status, body }).jobId
}
/** How far a push is: the queued ones counted, each other one named with its reason. */
export async function readPushNowJob(jobId: string): Promise<PushNowJob> {
  const res = await fetch(`${API}${PUSH_NOW}/${encodeURIComponent(jobId)}`, { credentials: 'include', cache: 'no-store' })
  return answerOf<PushNowJob>({ status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null })
}

/** Suppress / Activate: the offer off or on for one market (not a stock number). */
export const patchOfferActive = (productId: string, channel: string, marketplace: string | null, offerActive: boolean) =>
  send('PATCH', `/api/products/${encodeURIComponent(productId)}/offer-availability`, { markets: [{ channel, marketplace: marketplace ?? '', offerActive }] })

/** Ignore a channel report, with its reason (kept in the audit). */
export const postIgnoreReport = (id: string, reason: string) => send('POST', `/api/stock/channel-events/${encodeURIComponent(id)}/ignore`, { reason })
