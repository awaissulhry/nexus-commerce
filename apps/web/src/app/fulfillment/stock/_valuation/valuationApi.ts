/**
 * ISR v2 ST-11 — Stock › Valuation: every address the page reads and writes, in this one file (the screens hold none).
 *
 *   reads    LEVELS_URL + readMoreLevels   GET /api/stock?every=1&locationType=WAREHOUSE (own levels, every page) — Value now
 *                                          `every=1`: also the pieces on a parent and on a deleted product, as the year-end does
 *            KPIS_URL                      GET /api/stock/kpis (Amazon FBA apart, never added)
 *            turnoverUrl(days)             GET /api/stock/analytics/turnover?days=
 *            readAsOf(date, …)             GET /api/stock/as-of (every page, product × location)
 *            readCostLayers(productId)     GET /api/stock/cost-layers/:id?limit=500 (every layer, not only 10)
 *            yearEndUrl(year)              GET /api/stock/year-end-valuation?year=
 *            downloadYearEnd(year)         GET /api/stock/year-end-valuation/files?year= (the ZIP for the accountant)
 *   writes   recomputeWac(productId)       POST /api/stock/cost-layers/:id/recompute-wac
 *            saveSnapshot(run, year, note) POST /api/stock/year-end-valuation/snapshot
 * Each write is ONE press with its own Idempotency-Key through sendCommand (lib/command-key). The server keeps no receipt
 * for these two yet; both are safe twice (a recompute reads the layers again; a snapshot overwrites its year).
 */
import type { MatchAsk, MatchResult } from './layerCheckModel'
import { downloadResponse } from '@/design-system/lib/download'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerWords } from '../../_lib/readErrorWords'
import type { AsOfAnswer, AsOfGap, AsOfItem, CostLayersAnswer, StockLevelsAnswer } from './valuationModel'

const api = (path: string) => `${getBackendUrl()}/api${path}`

/** Own levels per read page (the server's cap) and the most pages read (10 000 levels). */
export const LEVELS_PAGE = 200
export const LEVELS_MAX_PAGES = 50

const LEVELS = `/stock?every=1&locationType=WAREHOUSE&pageSize=${LEVELS_PAGE}`
export const LEVELS_URL = `/api${LEVELS}`
export const KPIS_URL = '/api/stock/kpis'
export const turnoverUrl = (days: number) => `/api/stock/analytics/turnover?days=${days}`
export const yearEndUrl = (year: number) => `/api/stock/year-end-valuation?year=${year}`

/** Hands the ZIP to the browser under the name the server gives it. Answers why it did not come, or null. */
export async function downloadYearEnd(year: number): Promise<string | null> {
  try {
    const res = await fetch(api(`/stock/year-end-valuation/files?year=${year}`), { cache: 'no-store' })
    if (!res.ok) return answerWords(res.status, await res.json().catch(() => null))
    await downloadResponse(res, `year-end_${year}.zip`)
    return null
  } catch {
    return 'The server did not answer. Try again.'
  }
}

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(api(path), { cache: 'no-store', signal })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(answerWords(res.status, body))
  return body as T
}

/** Pages 2… of the own levels, after the live read of page 1. */
export async function readMoreLevels(totalPages: number, signal?: AbortSignal): Promise<StockLevelsAnswer['items']> {
  const out: StockLevelsAnswer['items'] = []
  for (let page = 2; page <= Math.min(totalPages, LEVELS_MAX_PAGES); page++) {
    out.push(...(await read<StockLevelsAnswer>(`${LEVELS}&page=${page}`, signal)).items)
  }
  return out
}

export interface AsOfRead { items: AsOfItem[]; gaps: AsOfGap[]; gapCount: number; cut: boolean }

/** Every page of the as-of read for one day (up to 5 000 products). */
export async function readAsOf(date: string, opts: { locationId?: string | null; fba?: boolean; value?: boolean }, signal?: AbortSignal): Promise<AsOfRead> {
  const items: AsOfItem[] = []
  const gaps: AsOfGap[] = []
  let gapCount = 0
  let cursor: string | null = null
  do {
    const p = new URLSearchParams({ date, limit: '500' })
    if (opts.locationId) p.set('locationId', opts.locationId)
    if (opts.fba) p.set('includeFba', '1')
    if (opts.value) p.set('value', '1')
    if (cursor) p.set('cursor', cursor)
    const body: AsOfAnswer = await read<AsOfAnswer>(`/stock/as-of?${p}`, signal)
    items.push(...body.items)
    gaps.push(...(body.gaps?.products ?? []))
    gapCount += body.gaps?.count ?? 0
    cursor = body.nextCursor
  } while (cursor && items.length < 5000)
  return { items, gaps, gapCount, cut: !!cursor }
}

export function readCostLayers(productId: string, signal?: AbortSignal): Promise<CostLayersAnswer> {
  return read<CostLayersAnswer>(`/stock/cost-layers/${encodeURIComponent(productId)}?limit=500`, signal)
}

export interface WriteAnswer<T> { ok: boolean; body: T | null; error: string | null }

async function write<T>(keyName: string, path: string, body: unknown): Promise<WriteAnswer<T>> {
  try {
    const { response, body: answer } = await sendCommand<T & { error?: string }>(commandKeyFor(keyName), api(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    return {
      ok: response.ok, body: response.ok ? (answer as T) : null,
      error: response.ok ? null : (typeof answer?.error === 'string' ? answer.error : answerWords(response.status, answer)),
    }
  } catch {
    return { ok: false, body: null, error: 'The server did not answer: it may or may not have happened. Load the new numbers before you try again.' }
  }
}

/** `run` names the press: a double click sends one key. */
export function recomputeWac(run: string, productId: string): Promise<WriteAnswer<{ productId: string; weightedAvgCostCents: number }>> {
  return write(`stock-wac-recompute:${productId}:${run}`, `/stock/cost-layers/${encodeURIComponent(productId)}/recompute-wac`, {})
}

export const LAYER_CHECK_URL = '/api/stock/layer-check'
/** Puts the cost layers of these products right, each by itself; `run` names the press. */
export function matchLayers(run: string, rows: readonly MatchAsk[]): Promise<WriteAnswer<{ results: MatchResult[] }>> {
  return write(`stock-layer-match:${run}`, '/stock/layer-check/match', { rows })
}
export function undoLayers(run: string, repairIds: readonly string[]): Promise<WriteAnswer<{ results: Array<{ repairId: string; ok: true } | { repairId: string; ok: false; code: string; error: string }> }>> {
  return write(`stock-layer-undo:${run}`, '/stock/layer-check/undo', { repairIds })
}

export function saveSnapshot(run: string, year: number, notes: string | null): Promise<WriteAnswer<Record<string, unknown>>> {
  return write(`stock-year-end-snapshot:${year}:${run}`, '/stock/year-end-valuation/snapshot', { year, notes })
}
