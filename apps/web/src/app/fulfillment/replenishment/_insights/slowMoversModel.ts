/**
 * ISR v2 RE-8 (lead ruling, option a) — the slow movers on Replenishment › Insights. The pure part; framework-free
 * (no React): the tests import it in Node.
 *
 *   GET  /api/fulfillment/replenishment/slow-movers?bucket=DORMANT|SLOW|OK|ALL&limit=50   (as the old SlowMoversCard read it)
 *   POST /api/fulfillment/replenishment/slow-movers/:id/suggest-markdown  { discountPercent: 10 }  → a notification to Pricing
 * The suggestion changes no price. The write-off (D3 A) is made on Stock › Insights › Slow movers: `writeOffHref`.
 */
import { isHidden, shownOr } from '../../../_shared/hidden/hiddenMoney'
import { stockHref } from '../../stock/_lib/stockRoutes'

export type SlowBucket = 'DORMANT' | 'SLOW' | 'OK' | 'ALL'
export const SLOW_BUCKETS: readonly SlowBucket[] = ['DORMANT', 'SLOW', 'OK', 'ALL']

export const BUCKET_WORDS: Record<SlowBucket, string> = {
  DORMANT: 'Dormant (>180 d)',
  SLOW: 'Slow (>90 d)',
  OK: 'OK',
  ALL: 'All',
}

export const ROW_BUCKET_TONE: Record<Exclude<SlowBucket, 'ALL'>, 'danger' | 'warning' | 'success'> = {
  DORMANT: 'danger',
  SLOW: 'warning',
  OK: 'success',
}

export interface SlowMoverRow {
  id: string
  sku: string
  name: string | null
  abcClass: string | null
  totalStock: number
  unitCostCents: number | null
  /** null = no cost known. */
  capitalTiedUpCents: number | null
  lastMovementAt: string | null
  daysSinceLastMovement: number | null
  bucket: Exclude<SlowBucket, 'ALL'>
}

export interface SlowMoversAnswer {
  /** Every match, also those past the limit; the capital is of the known costs only. */
  totals: { rows: number; totalCapitalTiedUpCents: number; withoutCost: number; totalUnits: number }
  rows: SlowMoverRow[]
}

export const SLOW_MOVERS_API = '/api/fulfillment/replenishment/slow-movers'
export const SLOW_MOVERS_LIMIT = 50
export const MARKDOWN_PERCENT = 10

export function slowMoversUrl(bucket: SlowBucket): string {
  return `${SLOW_MOVERS_API}?bucket=${bucket}&limit=${SLOW_MOVERS_LIMIT}`
}

/** The answer when it has its rows; else null (a broken answer is a failed read, never "no slow movers"). */
export function slowMoversFrom(body: unknown): SlowMoversAnswer | null {
  const b = body as SlowMoversAnswer | null
  if (!b || !Array.isArray(b.rows) || !b.totals) return null
  return b
}

const euros = (cents: number | undefined) => shownOr(cents, (c) => `€${Math.round(c / 100).toLocaleString('en-GB')}`)

const count = (n: number) => n.toLocaleString('en-GB')

/** "12 SKUs · €4,320 capital tied up · 2 without a cost · 310 units · the first 50 shown". No cost at all: "—", never €0. */
export function slowSummaryWords(a: SlowMoversAnswer): string {
  const { rows, totalCapitalTiedUpCents, withoutCost, totalUnits } = a.totals
  return [
    `${count(rows)} ${rows === 1 ? 'SKU' : 'SKUs'}`,
    isHidden(totalCapitalTiedUpCents) ? 'capital tied up: hidden' : `${rows > 0 && withoutCost === rows ? '—' : euros(totalCapitalTiedUpCents)} capital tied up`,
    withoutCost > 0 && `${count(withoutCost)} without a cost`,
    `${count(totalUnits)} units`,
    a.rows.length > 0 && rows > a.rows.length && `the first ${count(a.rows.length)} shown`,
  ].filter(Boolean).join(' · ')
}

/** The cells of one row: stock, capital in full euros, last move ("never", "214 d"), the bucket pill. */
export function slowRowWords(r: SlowMoverRow): { stock: string; capital: string; lastMove: string; abc: string; bucket: string } {
  return {
    stock: r.totalStock.toLocaleString('en-GB'),
    capital: r.capitalTiedUpCents === null ? '—' : euros(r.capitalTiedUpCents),
    lastMove: r.daysSinceLastMovement == null ? 'never' : `${r.daysSinceLastMovement} d`,
    abc: r.abcClass ?? '—',
    bucket: BUCKET_WORDS[r.bucket],
  }
}

/** The markdown suggestion's request: its path, body and command-key name (one Idempotency-Key per press). */
export function markdownRequest(id: string): { path: string; body: Record<string, unknown>; keyName: string } {
  return { path: `${SLOW_MOVERS_API}/${encodeURIComponent(id)}/suggest-markdown`, body: { discountPercent: MARKDOWN_PERCENT }, keyName: `replenishment-slow-movers-markdown:${id}` }
}

/** The confirm dialog's words (the old card's, with the page names instead of paths). */
export function markdownConfirm(sku: string): { title: string; text: string; button: string } {
  return {
    title: `Suggest a ${MARKDOWN_PERCENT} % markdown for ${sku}?`,
    text: 'Creates a markdown suggestion for Pricing. The price changes only when someone applies it there.',
    button: 'Suggest markdown',
  }
}

/** The toast after the answer: success, or the server's words. */
export function markdownToast(sku: string, ok: boolean, words?: string): string {
  return ok ? `Markdown suggestion sent to Pricing for ${sku}.` : `Markdown suggestion for ${sku} failed: ${words ?? 'Nexus did not answer.'}`
}

/** "Write off…" on Stock › Insights › Slow movers, that product found there; a product that moved in the last 30 days is
 *  not on that list: null. */
export function writeOffHref(r: Pick<SlowMoverRow, 'sku' | 'daysSinceLastMovement'>): string | null {
  const days = r.daysSinceLastMovement
  if (days != null && days < 30) return null
  return stockHref('insights', { view: 'slow-movers', q: r.sku, ...(days != null && days < 90 ? { idle: days < 60 ? '30' : '60' } : {}) })
}
