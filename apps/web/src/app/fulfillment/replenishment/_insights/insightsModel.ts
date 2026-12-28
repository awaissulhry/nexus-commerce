/**
 * ISR v2 RE-7 — Replenishment › Insights, the pure part (board R19; states R18b). Framework-free (no React): the tests
 * import it in Node. Every number as the server gives it; what the server does not have yet says so.
 *
 *   abcView(snapshot)        GET /stock/analytics/abc → the A/B/C/D counts and shares, "214 SKUs · Mon 8 Dec"
 *   eoqRows / eoqNote        GET /stock/analytics/eoq → one row per product and place: yearly units, order cost, unit
 *                            cost, EOQ, the reorder qty set now, and the note OK / Differs / No sales / Not set
 *   cannibalRows             GET …/replenishment/cannibalization → Grew · Shrank · Strength · Since
 *   jumpRows                 GET …/replenishment/sales-jumps → the SKUs that sell at least twice as fast as in the last 30 days
 *   newListingWords          GET …/products/:id/new-listing-demand → like (comparables), first 30 days ≈ units
 */

import { HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { channelWords } from '../../outbound/_lib/outboundWords'

const ROME = 'Europe/Rome'

// ── ABC ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AbcClass = 'A' | 'B' | 'C' | 'D'
export const ABC_CLASSES: readonly AbcClass[] = ['A', 'B', 'C', 'D']

export interface AbcSnapshot {
  snapshotAt: string | null
  productsClassified: number
  counts: Record<string, number>
}

/** What each class means: the server's default bands (abc-classification.service: A 80 %, B next 15 %, D no sale). */
export const ABC_MEANING: Record<AbcClass, string> = {
  A: 'top 80 % of revenue',
  B: 'next 15 % of revenue',
  C: 'last 5 % of revenue',
  D: 'no sale in the window · not reordered',
}

export const ABC_TONE: Record<AbcClass, 'cat-1' | 'cat-2' | 'cat-3' | 'cat-4'> = { A: 'cat-1', B: 'cat-2', C: 'cat-3', D: 'cat-4' }

export interface AbcView {
  total: number
  /** "Mon 8 Dec" (Rome calendar) of the latest class change; null when never computed. */
  at: string | null
  classes: Array<{ cls: AbcClass; count: number; share: number }>
}

/** Null when nothing is classified yet (the R18b "No ABC classes yet" state). */
export function abcView(s: AbcSnapshot | null): AbcView | null {
  if (!s || !s.counts || !s.productsClassified) return null
  const total = s.productsClassified
  const at = s.snapshotAt
    ? new Intl.DateTimeFormat('en-GB', { timeZone: ROME, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(s.snapshotAt)).replace(/,/g, '')
    : null
  return {
    total,
    at,
    classes: ABC_CLASSES.map(cls => {
      const count = s.counts[cls] ?? 0
      return { cls, count, share: total ? Math.round((count / total) * 100) : 0 }
    }),
  }
}

/** The recompute answer in one line: "ABC classes recomputed over 90 days: A 31 · B 58 · C 96 · D 29." */
export function recomputeWords(body: unknown): string {
  const b = body as { windowDays?: number; totals?: { skusInA: number; skusInB: number; skusInC: number; skusInD: number } } | null
  const t = b?.totals
  if (!t) return 'ABC classes recomputed.'
  return `ABC classes recomputed${b?.windowDays ? ` over ${b.windowDays} days` : ''}: A ${t.skusInA} · B ${t.skusInB} · C ${t.skusInC} · D ${t.skusInD}.`
}

// ── EOQ ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface EoqRecommendation {
  stockLevelId: string
  productId: string
  sku: string
  name: string
  thumbnailUrl: string | null
  location: { id: string; code: string | null; name: string | null } | null
  currentReorderQuantity: number | null
  inputs: { unitsSoldInWindow: number; annualDemand: number; costCents: number; orderCostCents: number; carryingPct: number }
  recommendation: { eoq: number | null; rop: number | null; safetyStock: number }
}

export interface EoqAnswer { windowDays: number; recommendations: EoqRecommendation[] }

export type EoqNote = 'ok' | 'differs' | 'no-sales' | 'not-set'

export const EOQ_NOTE_WORDS: Record<EoqNote, { word: string; tone: 'success' | 'info' | 'neutral' | 'warning' }> = {
  ok: { word: 'OK', tone: 'success' },
  differs: { word: 'Differs', tone: 'info' },
  'no-sales': { word: 'No sales', tone: 'neutral' },
  'not-set': { word: 'Not set', tone: 'warning' },
}

/** OK when the reorder qty set now is within 10 % of the EOQ; no EOQ (no sales or no cost) → "No sales". */
export function eoqNote(r: EoqRecommendation): EoqNote {
  const eoq = r.recommendation.eoq
  if (eoq == null) return 'no-sales'
  const now = r.currentReorderQuantity
  if (now == null || now <= 0) return 'not-set'
  return Math.abs(now - eoq) / eoq <= 0.1 ? 'ok' : 'differs'
}

export interface EoqRow {
  id: string
  productId: string
  sku: string
  name: string
  thumbnailUrl: string | null
  place: string | null
  yearlyUnits: number
  /** Both `undefined` when the server kept them back. */
  orderCostCents: number | undefined
  unitCostCents: number | null | undefined
  eoq: number | null
  reorderNow: number | null
  note: EoqNote
}

export function eoqRows(answer: EoqAnswer | null): EoqRow[] | null {
  if (!answer || !Array.isArray(answer.recommendations)) return null
  return answer.recommendations.map(r => ({
    id: r.stockLevelId,
    productId: r.productId,
    sku: r.sku,
    name: r.name,
    thumbnailUrl: r.thumbnailUrl,
    place: r.location?.code ?? r.location?.name ?? null,
    yearlyUnits: Math.round(r.inputs.annualDemand),
    orderCostCents: r.inputs.orderCostCents,
    unitCostCents: isHidden(r.inputs.costCents) ? undefined : r.inputs.costCents > 0 ? r.inputs.costCents : null,
    eoq: r.recommendation.eoq,
    reorderNow: r.currentReorderQuantity,
    note: eoqNote(r),
  }))
}

export function filterEoq(rows: readonly EoqRow[], f: { q: string; notes: readonly EoqNote[] }): EoqRow[] {
  const q = f.q.trim().toLowerCase()
  return rows.filter(r => (!q || `${r.sku} ${r.name}`.toLowerCase().includes(q)) && (!f.notes.length || f.notes.includes(r.note)))
}

/** "€3.10", "€34.50" — a unit price keeps its cents; "—" when not known. */
export function unitEuros(cents: number | null | undefined): string {
  if (isHidden(cents)) return HIDDEN_WORD
  if (cents == null || !Number.isFinite(cents)) return '—'
  return `€${(cents / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** The footer's words: where the yearly units come from and the EOQ formula the server uses. */
export function eoqFootWords(answer: EoqAnswer | null): string {
  const days = answer?.windowDays ?? 90
  return `yearly units from the last ${days} days of sales · EOQ = √(2 × yearly units × order cost ÷ holding cost)`
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function eoqCsv(rows: readonly EoqRow[]): string {
  const head = ['SKU', 'Product', 'Place', 'Yearly units', 'Order cost (EUR)', 'Unit cost (EUR)', 'EOQ', 'Reorder qty now', 'Note']
  return [head, ...rows.map(r => [
    r.sku, r.name, r.place ?? '', r.yearlyUnits, isHidden(r.orderCostCents) ? HIDDEN_WORD : (r.orderCostCents / 100).toFixed(2), isHidden(r.unitCostCents) ? HIDDEN_WORD : r.unitCostCents === null ? '' : (r.unitCostCents / 100).toFixed(2),
    r.eoq ?? '', r.reorderNow ?? '', EOQ_NOTE_WORDS[r.note].word,
  ])].map(r => r.map(csvCell).join(',')).join('\n')
}

// ── Cannibalization ──────────────────────────────────────────────────────────────────────────────────────────────

export interface CannibalFinding {
  newSku: string
  newProductId: string | null
  launchDay: string
  candidates: Array<{ sku: string; velocityDeltaPercent: number; preVelocityPerDay: number; postVelocityPerDay: number }>
}

export interface CannibalRow { id: string; grew: string; shrank: string; strength: string; since: string }

/** One row per (new SKU, SKU that sold less); strength = the sales change of the older SKU, as the server measured it. */
export function cannibalRows(body: { findings?: CannibalFinding[] } | null): CannibalRow[] | null {
  if (!body || !Array.isArray(body.findings)) return null
  return body.findings.flatMap(f => f.candidates.map(c => {
    const v = Math.round(c.velocityDeltaPercent)
    return {
      id: `${f.newSku}>${c.sku}`,
      grew: f.newSku,
      shrank: c.sku,
      strength: v === 0 ? '0 %' : `${v > 0 ? '+' : '−'}${Math.abs(v)} %`,
      since: new Intl.DateTimeFormat('en-GB', { timeZone: ROME, month: 'short', year: 'numeric' }).format(new Date(f.launchDay)),
    }
  }))
}

// ── Signals: sales jumps ─────────────────────────────────────────────────────────────────────────────────────────

export interface SalesJump { productId: string; sku: string; name: string; channel: string; marketplace: string; perDayNow: number; perDayBefore: number; ratio: number }
export interface SalesJumpsAnswer { total: number; jumps: SalesJump[] }

export interface JumpRow { id: string; sku: string; name: string; where: string; speed: string; times: string }

const one = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB')

/** null while not read, or a broken answer: that is never "no jump". */
export function jumpRows(body: SalesJumpsAnswer | null): JumpRow[] | null {
  if (!body || !Array.isArray(body.jumps)) return null
  return body.jumps.map(j => ({
    id: `${j.sku}:${j.channel}:${j.marketplace}`, sku: j.sku, name: j.name,
    where: channelWords(j.channel, j.marketplace === 'GLOBAL' ? null : j.marketplace), speed: `${one(j.perDayNow)} a day, was ${one(j.perDayBefore)}`, times: `×${one(j.ratio)}`,
  }))
}

// ── Demand for a new listing ─────────────────────────────────────────────────────────────────────────────────────

export interface NewListingEstimate {
  sku: string
  comparableCount: number
  estimatedVelocityPerDay: number | null
  windowDays: number
  comparables: Array<{ sku: string; velocityPerDay: number }>
}

/** "MOSS-BOOT-BRN-43, -42" (the family prefix once), "≈ 18 units" in its first 30 days; nothing to compare → says so. */
export function newListingWords(e: NewListingEstimate | null): { like: string; first30: string } | null {
  if (!e) return null
  if (e.estimatedVelocityPerDay == null || !e.comparables.length) {
    return { like: 'No similar SKU with enough sales', first30: 'Not measured yet' }
  }
  const skus = e.comparables.slice(0, 3).map(c => c.sku)
  const like = skus.length > 1 ? `${skus.join(', ')}${e.comparableCount > 3 ? ` +${e.comparableCount - 3}` : ''}` : skus[0]
  return { like, first30: `≈ ${Math.round(e.estimatedVelocityPerDay * 30).toLocaleString('en-GB')} units` }
}

/** The SKUs to estimate: the ones with no sales in the EOQ window (a new listing), else every SKU. One per product. */
export function newListingChoices(rows: readonly EoqRow[] | null): Array<{ productId: string; sku: string }> {
  if (!rows) return []
  const seen = new Set<string>()
  const fresh = rows.filter(r => r.note === 'no-sales')
  const pick = (fresh.length ? fresh : rows).filter(r => (seen.has(r.productId) ? false : (seen.add(r.productId), true)))
  return pick.map(r => ({ productId: r.productId, sku: r.sku })).sort((a, b) => a.sku.localeCompare(b.sku))
}

// ── Links to what moved to Stock (Owner ruling): the Stock pages on disk today; the Stock moves redirect them ──────────────────────────────────────────────────────────────────

export const KEPT_ON_STOCK = [
  { label: 'Slow movers', href: '/fulfillment/stock/insights?view=slow-movers' },
  { label: 'Stockouts', href: '/fulfillment/stock/insights' },
  { label: 'Pan-EU distribution', href: '/fulfillment/stock/amazon-fba?view=centres' },
] as const
