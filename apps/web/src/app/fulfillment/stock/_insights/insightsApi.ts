/**
 * ISR v2 ST-12 — Stock › Insights: its reads and writes (the one file that names the routes).
 *
 *   INSIGHTS_READS.*                 the `/api/…` reads the page polls (useAreaLive adds the backend URL)
 *   readWriteOffMoves(from, signal)  every WRITE_OFF movement since `from` (pages of 500, up to WRITE_OFF_PAGES)
 *   runSweep()                       POST …/stockouts/sweep ("Run the sweep now"; safe to repeat)
 *   suggestMarkdown / markWriteOff   POST …/slow-movers/:id/suggest-markdown | flag-write-off: a note in Nexus, no price
 *                                    or stock changes
 * The write-off itself is sent by Overview's Adjust (../_overview/StockBulk → bulkApi), not from here.
 * Every write goes through sendCommand with its own slot: one key per press.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { IDLE_DAYS, READ_LIMIT, type ApiMovement, type MovementsAnswer } from './insightsModel'

export const INSIGHTS_READS = {
  stockouts: (windowDays: number) => `/api/fulfillment/replenishment/stockouts/events?status=all&limit=${READ_LIMIT}&sinceDays=${windowDays}`,
  sweepStatus: '/api/fulfillment/replenishment/stockouts/status',
  slowMovers: `/api/fulfillment/replenishment/slow-movers?bucket=ALL&minDays=${IDLE_DAYS[0]}&limit=${READ_LIMIT}`,
  kpis: '/api/stock/kpis',
  marks: '/api/stock/write-off-marks',
} as const

/** Pages of 500 write-off movements read; past it the section says the count is cut. */
export const WRITE_OFF_PAGES = 10

export async function readWriteOffMoves(from: string, signal?: AbortSignal): Promise<{ moves: ApiMovement[]; cut: boolean } | null> {
  const moves: ApiMovement[] = []
  let cursor: string | null = null
  for (let page = 0; page < WRITE_OFF_PAGES; page++) {
    const q = new URLSearchParams({ reason: 'WRITE_OFF', from, limit: String(READ_LIMIT) })
    if (cursor) q.set('cursor', cursor)
    try {
      const res = await fetch(`${getBackendUrl()}/api/stock/movements?${q.toString()}`, { cache: 'no-store', signal })
      if (!res.ok) return null
      const body = (await res.json()) as MovementsAnswer
      moves.push(...(body.movements ?? []))
      cursor = body.nextCursor ?? null
    } catch {
      return null
    }
    if (!cursor) return { moves, cut: false }
  }
  return { moves, cut: true }
}

export interface WriteAnswer { ok: boolean; status: number; body: Record<string, unknown> | null; error: string | null }

async function post(slot: string, path: string, body: unknown): Promise<WriteAnswer> {
  try {
    const { response, body: answer } = await sendCommand<Record<string, unknown>>(commandKeyFor(slot), `${getBackendUrl()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    const error = answer && typeof answer.error === 'string' ? answer.error : null
    return { ok: response.ok, status: response.status, body: answer, error: response.ok ? null : error ?? `The server answered ${response.status}. Nothing was changed.` }
  } catch {
    return { ok: false, status: 0, body: null, error: 'No answer from the server. Check the connection, then try again.' }
  }
}

export const runSweep = () => post('stock-insights-sweep', '/api/fulfillment/replenishment/stockouts/sweep', {})

export const suggestMarkdown = (productId: string, discountPercent: number, userId: string | null) =>
  post(`stock-insights-markdown:${productId}`, `/api/fulfillment/replenishment/slow-movers/${encodeURIComponent(productId)}/suggest-markdown`, { discountPercent, ...(userId ? { userId } : {}) })

export const markWriteOff = (productId: string, reason: string, userId: string | null) =>
  post(`stock-insights-mark:${productId}`, `/api/fulfillment/replenishment/slow-movers/${encodeURIComponent(productId)}/flag-write-off`, { ...(reason.trim() ? { reason: reason.trim() } : {}), ...(userId ? { userId } : {}) })
