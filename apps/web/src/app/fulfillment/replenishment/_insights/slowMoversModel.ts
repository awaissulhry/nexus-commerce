/**
 * ISR v2 RE-8 (lead ruling, option a) — the slow movers kept on Replenishment › Insights until they move (the list to
 * Stock › Analytics, markdowns to Pricing). The pure part; framework-free (no React): the tests import it in Node.
 *
 *   GET  /api/fulfillment/replenishment/slow-movers?bucket=DORMANT|SLOW|OK|ALL&limit=50   (as the old SlowMoversCard read it)
 *   POST /api/fulfillment/replenishment/slow-movers/:id/suggest-markdown  { discountPercent: 10 }  → a notification to Pricing
 *   POST /api/fulfillment/replenishment/slow-movers/:id/flag-write-off    {}                       → a notification for review
 * Neither action changes a price or a stock count.
 */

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
  capitalTiedUpCents: number
  lastMovementAt: string | null
  daysSinceLastMovement: number | null
  bucket: Exclude<SlowBucket, 'ALL'>
}

export interface SlowMoversAnswer {
  totals: { rows: number; totalCapitalTiedUpCents: number; totalUnits: number }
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

const euros = (cents: number) => `€${Math.round(cents / 100).toLocaleString('en-GB')}`

/** "12 SKUs · €4,320 capital tied up · 310 units". */
export function slowSummaryWords(a: SlowMoversAnswer): string {
  const n = a.totals.rows
  return `${n.toLocaleString('en-GB')} ${n === 1 ? 'SKU' : 'SKUs'} · ${euros(a.totals.totalCapitalTiedUpCents)} capital tied up · ${a.totals.totalUnits.toLocaleString('en-GB')} units`
}

/** The cells of one row: stock, capital in full euros, last move ("never", "214 d"), the bucket pill. */
export function slowRowWords(r: SlowMoverRow): { stock: string; capital: string; lastMove: string; abc: string; bucket: string } {
  return {
    stock: r.totalStock.toLocaleString('en-GB'),
    capital: euros(r.capitalTiedUpCents),
    lastMove: r.daysSinceLastMovement == null ? 'never' : `${r.daysSinceLastMovement} d`,
    abc: r.abcClass ?? '—',
    bucket: BUCKET_WORDS[r.bucket],
  }
}

export type SlowAction = 'markdown' | 'write-off'

/** The request of one action: its path, body and command-key name (one Idempotency-Key per press). */
export function slowActionRequest(action: SlowAction, id: string): { path: string; body: Record<string, unknown>; keyName: string } {
  const at = `${SLOW_MOVERS_API}/${encodeURIComponent(id)}`
  return action === 'markdown'
    ? { path: `${at}/suggest-markdown`, body: { discountPercent: MARKDOWN_PERCENT }, keyName: `replenishment-slow-movers-markdown:${id}` }
    : { path: `${at}/flag-write-off`, body: {}, keyName: `replenishment-slow-movers-write-off:${id}` }
}

/** The confirm dialog's words (the old card's, with the page names instead of paths). */
export function slowActionConfirm(action: SlowAction, sku: string): { title: string; text: string; button: string } {
  return action === 'markdown'
    ? {
      title: `Suggest a ${MARKDOWN_PERCENT} % markdown for ${sku}?`,
      text: 'Creates a markdown suggestion for Pricing. The price changes only when someone applies it there.',
      button: 'Suggest markdown',
    }
    : {
      title: `Flag ${sku} for write-off?`,
      text: 'Records a write-off candidate for review. No stock changes until a write-off is confirmed.',
      button: 'Flag write-off',
    }
}

/** The toast after the answer: success, or the server's words. */
export function slowActionToast(action: SlowAction, sku: string, ok: boolean, words?: string): string {
  if (ok) return action === 'markdown' ? `Markdown suggestion sent to Pricing for ${sku}.` : `${sku} flagged for write-off review.`
  return `${action === 'markdown' ? 'Markdown suggestion' : 'Write-off flag'} for ${sku} failed: ${words ?? 'Nexus did not answer.'}`
}
