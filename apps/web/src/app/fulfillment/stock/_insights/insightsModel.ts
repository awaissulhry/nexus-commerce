/**
 * ISR v2 ST-12 — Stock › Insights (boards S15, S15b, S15P, S15s), as pure functions. No React: the tests import it.
 *
 *   The address is the state: `?view=stockouts|slow-movers|write-offs` (default stockouts) and each view's filters.
 *   parseInsightsParams / serializeInsightsParams   defaults are left out, so a plain visit stays `/insights`
 *
 *   Stockouts   (GET …/stockouts/events, every event that STARTED in the window, up to 500)
 *     stockoutRows(items, now)      one row per event: product (SKU), warehouse, out → back (or now), days, the pace
 *                                   before it, lost units / sales / margin (null = not known: no price or no cost)
 *     filterStockouts(rows, p)      status, warehouse, found by, SKU — the tiles are counted from what is left, so they
 *                                   follow the filters (ST-1 §6.3 "KPIs ignore the filters" fixed)
 *     stockoutTiles(rows)           Stockouts · Days out of stock · Lost units · Lost sales · Lost margin; a sum over
 *                                   rows that do not all know their money says how many it leaves out
 *     stockoutWeeks(rows, …)        new stockouts per week (per day for a 7–30 d window), stacked by warehouse
 *     marginByWarehouse(rows)       where the margin went (the read carries no brand: by warehouse)
 *
 *   Slow movers (GET …/replenishment/slow-movers?bucket=ALL — own warehouses, last MOVEMENT, not last sale)
 *     slowRows(items) / filterSlow  Dormant (no movement in 180 d, or never) · Slow (90–180 d) · Idle (under 90 d,
 *                                   only when "No movement in" is set below 90 d)
 *     slowTiles(rows, stockValue)   Dormant · Slow · Capital tied up (and its share of the stock value at cost price)
 *     ageBuckets(rows)              own units by days since the last movement: 30–60 · 60–90 · 90–180 · over 180
 *
 *   Write-offs  (GET /stock/movements?reason=WRITE_OFF&from=…)
 *     writeOffByReason(moves)       units per fiscal reason, read from the movement note's "[PICK]"
 *     writeOffBody(…)               the write: POST /stock/adjust-location (absolute + expected), reason WRITE_OFF,
 *                                   the pick and the note in the note; own WAREHOUSE levels only (never Amazon FBA)
 */
import { toParams, type SearchInput } from '../../_area/window/windowParam'
import type { CountBody } from '../_overview/countModel'

export const INSIGHTS_VIEWS = ['stockouts', 'slow-movers', 'write-offs'] as const
export type InsightsView = (typeof INSIGHTS_VIEWS)[number]
export const VIEW_WORDS: Record<InsightsView, string> = { stockouts: 'Stockouts', 'slow-movers': 'Slow movers', 'write-offs': 'Write-offs' }

export const WINDOWS = [7, 30, 90, 180, 365] as const
export const IDLE_DAYS = [30, 60, 90, 180, 365] as const
export const STOCKOUT_STATUSES = ['open', 'closed'] as const
export const FOUND_BY = ['cron', 'movement', 'manual'] as const
export const SLOW_GROUPS = ['dormant', 'slow', 'idle'] as const
export type SlowGroup = (typeof SLOW_GROUPS)[number]
export const PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50
/** The reads ask for this many rows; a full answer says the list may be cut. */
export const READ_LIMIT = 500

export interface InsightsParams {
  view: InsightsView
  /** Stockouts: the window in days (events that started in it). */
  window: number
  status: string[]
  location: string[]
  found: string[]
  q: string
  /** Slow movers: the groups shown ([] = Dormant and Slow and, below 90 d, Idle). */
  group: string[]
  /** Slow movers: "No movement in" at least this many days. */
  idle: number
  /** Write-offs: the window in days. */
  woWindow: number
  page: number
  pageSize: number
}

export const DEFAULT_INSIGHTS: InsightsParams = {
  view: 'stockouts', window: 90, status: [], location: [], found: [], q: '', group: [], idle: 90, woWindow: 365, page: 1, pageSize: DEFAULT_PAGE_SIZE,
}

const list = (raw: string | null) => [...new Set((raw ?? '').split(',').map((v) => v.trim()).filter(Boolean))]
const pick = (raw: string | null, allowed: readonly string[]) => list(raw).map((v) => v.toLowerCase()).filter((v) => allowed.includes(v))
const oneOf = (raw: string | null, allowed: readonly number[], fallback: number) => {
  const v = Number(raw)
  return allowed.includes(v) ? v : fallback
}
const positive = (raw: string | null, fallback: number) => {
  const v = Number(raw)
  return Number.isSafeInteger(v) && v > 0 ? v : fallback
}

export function parseInsightsParams(search: SearchInput): InsightsParams {
  const p = toParams(search)
  const view = (p.get('view') ?? '').trim().toLowerCase()
  return {
    view: (INSIGHTS_VIEWS as readonly string[]).includes(view) ? (view as InsightsView) : 'stockouts',
    window: oneOf(p.get('window'), WINDOWS, DEFAULT_INSIGHTS.window),
    status: pick(p.get('status'), STOCKOUT_STATUSES),
    location: list(p.get('location')),
    found: pick(p.get('found'), FOUND_BY),
    q: (p.get('q') ?? '').trim(),
    group: pick(p.get('group'), SLOW_GROUPS),
    idle: oneOf(p.get('idle'), IDLE_DAYS, DEFAULT_INSIGHTS.idle),
    woWindow: oneOf(p.get('woWindow'), WINDOWS, DEFAULT_INSIGHTS.woWindow),
    page: positive(p.get('page'), 1),
    pageSize: oneOf(p.get('pageSize'), PAGE_SIZES, DEFAULT_PAGE_SIZE),
  }
}

const OWN_KEYS = ['view', 'window', 'status', 'location', 'found', 'q', 'group', 'idle', 'woWindow', 'page', 'pageSize'] as const

export function serializeInsightsParams(s: InsightsParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  const d = DEFAULT_INSIGHTS
  if (s.view !== d.view) p.set('view', s.view)
  if (s.window !== d.window) p.set('window', String(s.window))
  if (s.status.length) p.set('status', s.status.join(','))
  if (s.location.length) p.set('location', s.location.join(','))
  if (s.found.length) p.set('found', s.found.join(','))
  if (s.q) p.set('q', s.q)
  if (s.group.length) p.set('group', s.group.join(','))
  if (s.idle !== d.idle) p.set('idle', String(s.idle))
  if (s.woWindow !== d.woWindow) p.set('woWindow', String(s.woWindow))
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== d.pageSize) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

/** The filters on in the view shown (the count beside Clear). */
export function filtersOn(s: InsightsParams): number {
  if (s.view === 'stockouts') return [s.q, s.status.length, s.location.length, s.found.length].filter(Boolean).length
  if (s.view === 'slow-movers') return [s.q, s.group.length, s.idle !== DEFAULT_INSIGHTS.idle].filter(Boolean).length
  return 0
}

export function cleared(s: InsightsParams): InsightsParams {
  return { ...s, q: '', status: [], location: [], found: [], group: [], idle: DEFAULT_INSIGHTS.idle, page: 1 }
}

/* ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export const n = (v: number) => v.toLocaleString('en-GB')
export const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`
const DAY = 86_400_000
const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
/** "2 Dec" (the boards' short day; "Sept" as the boards write it). */
export const dayWords = (iso: string | number) => SHORT.format(new Date(iso)).replace('Sep', 'Sept').replace('Septt', 'Sept')
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/* ── Stockouts ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface ApiStockout {
  id: string
  productId: string
  sku: string
  locationId: string | null
  location?: { code: string; name: string } | null
  startedAt: string
  endedAt: string | null
  detectedBy: string
  closedBy?: string | null
  velocityAtStart: string | number | null
  durationDays: string | number | null
  estimatedLostUnits: number | null
  estimatedLostRevenue: number | null
  estimatedLostMargin: number | null
  unitCostCents?: number | null
  sellingPriceCents?: number | null
  notes?: string | null
}
export interface StockoutsAnswer { items: ApiStockout[]; count: number }
export interface StockoutStatus { cron?: { scheduled?: boolean; lastRunAt?: string | null } | null }

export interface StockoutRow {
  id: string
  productId: string
  sku: string
  locationId: string
  warehouse: string
  startedAt: string
  endedAt: string | null
  open: boolean
  days: number
  pace: number
  /** null = not estimated yet (an open stockout gets its estimate from the nightly sweep). */
  lostUnits: number | null
  /** Cents; null = the event has no selling price. */
  lostSales: number | null
  /** Cents; null = no price or no cost: the margin is not known. */
  lostMargin: number | null
  foundBy: string
  note: string
}

const num = (v: unknown): number | null => {
  const x = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(x) ? x : null
}

export function stockoutRows(items: readonly ApiStockout[], now: number): StockoutRow[] {
  return items.map((e) => {
    const open = e.endedAt == null
    const stored = num(e.durationDays)
    const days = stored ?? Math.max(0, ((open ? now : Date.parse(e.endedAt as string)) - Date.parse(e.startedAt)) / DAY)
    return {
      id: e.id,
      productId: e.productId,
      sku: e.sku,
      locationId: e.locationId ?? '',
      warehouse: e.location?.code ?? (e.locationId ? 'Unknown warehouse' : 'All warehouses'),
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      open,
      days,
      pace: num(e.velocityAtStart) ?? 0,
      lostUnits: e.estimatedLostUnits ?? null,
      lostSales: e.estimatedLostRevenue ?? null,
      lostMargin: e.estimatedLostMargin ?? null,
      foundBy: e.detectedBy,
      note: (e.notes ?? '').trim(),
    }
  })
}

export const FOUND_WORDS: Record<string, string> = { cron: 'Sweep', movement: 'Movement', manual: 'Manual' }
export const foundWords = (v: string) => FOUND_WORDS[v] ?? v

export function filterStockouts(rows: readonly StockoutRow[], p: InsightsParams): StockoutRow[] {
  const q = p.q.toLowerCase()
  return rows
    .filter((r) => !p.status.length || p.status.includes(r.open ? 'open' : 'closed'))
    .filter((r) => !p.location.length || p.location.includes(r.locationId))
    .filter((r) => !p.found.length || p.found.includes(r.foundBy))
    .filter((r) => !q || r.sku.toLowerCase().includes(q))
    .sort((a, b) => (b.lostMargin ?? -1) - (a.lostMargin ?? -1) || b.days - a.days)
}

/** A sum of the known amounts, and how many rows did not know theirs. */
export interface Known { cents: number | null; unknown: number }
function known(values: readonly (number | null)[]): Known {
  const have = values.filter((v): v is number => v != null)
  return { cents: have.length ? have.reduce((a, v) => a + v, 0) : null, unknown: values.length - have.length }
}

export interface StockoutTiles { count: number; open: number; days: number; lostUnits: number; unestimated: number; lostSales: Known; lostMargin: Known }

/** Why a stockout's estimate is missing: not swept yet, or no price / cost on the product. */
export function missingWhy(r: StockoutRow, what: string): string {
  return r.lostUnits == null ? 'estimated by the nightly sweep; not swept yet' : what
}

export function stockoutTiles(rows: readonly StockoutRow[]): StockoutTiles {
  return {
    count: rows.length,
    open: rows.filter((r) => r.open).length,
    days: Math.round(rows.reduce((a, r) => a + r.days, 0)),
    lostUnits: rows.reduce((a, r) => a + (r.lostUnits ?? 0), 0),
    unestimated: rows.filter((r) => r.lostUnits == null).length,
    lostSales: known(rows.map((r) => r.lostSales)),
    lostMargin: known(rows.map((r) => r.lostMargin)),
  }
}

/** The tile's line under a money sum: what it is, and how many rows it leaves out. */
export function knownHint(k: Known, what: string, missing: string): string {
  if (k.cents == null) return k.unknown ? `not known: ${missing}` : what
  return k.unknown ? `${what} · ${n(k.unknown)} unknown` : what
}

export interface WarehouseKey { id: string; label: string }

/** The warehouses the rows name, in the order of their stockout count (the chart key, the filter). */
export function stockoutWarehouses(rows: readonly StockoutRow[]): WarehouseKey[] {
  const seen = new Map<string, { label: string; count: number }>()
  for (const r of rows) {
    const w = seen.get(r.locationId) ?? { label: r.warehouse, count: 0 }
    w.count += 1
    seen.set(r.locationId, w)
  }
  return [...seen.entries()].sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label)).map(([id, w]) => ({ id, label: w.label }))
}

export interface Bucket { id: string; start: number; value: number; parts: Record<string, number> }

/** New stockouts per week (per day for a window up to 30 d), oldest first, each split by warehouse id. */
export function stockoutWeeks(rows: readonly StockoutRow[], windowDays: number, now: number): { step: 'day' | 'week'; buckets: Bucket[] } {
  const step = windowDays <= 30 ? 'day' : 'week'
  const size = step === 'day' ? DAY : 7 * DAY
  const today = Math.floor(now / DAY) * DAY
  const count = Math.ceil(windowDays / (step === 'day' ? 1 : 7))
  // The last bucket ends with today.
  const first = today + DAY - count * size
  const buckets: Bucket[] = Array.from({ length: count }, (_, i) => ({ id: isoDay(first + i * size), start: first + i * size, value: 0, parts: {} }))
  for (const r of rows) {
    const i = Math.floor((Date.parse(r.startedAt) - first) / size)
    const b = buckets[Math.min(Math.max(i, 0), count - 1)]
    if (!b) continue
    b.value += 1
    b.parts[r.locationId] = (b.parts[r.locationId] ?? 0) + 1
  }
  return { step, buckets }
}

export interface MarginBar { id: string; label: string; cents: number | null; stockouts: number }

/** Lost margin per warehouse, biggest first; a warehouse whose margin is not known says "—". */
export function marginByWarehouse(rows: readonly StockoutRow[]): MarginBar[] {
  const by = new Map<string, MarginBar>()
  for (const r of rows) {
    const bar = by.get(r.locationId) ?? { id: r.locationId, label: r.warehouse, cents: null, stockouts: 0 }
    bar.stockouts += 1
    if (r.lostMargin != null) bar.cents = (bar.cents ?? 0) + r.lostMargin
    by.set(r.locationId, bar)
  }
  return [...by.values()].sort((a, b) => (b.cents ?? -1) - (a.cents ?? -1))
}

/** "2 Dec → 8 Dec" / "9 Dec → now". */
export const outWords = (r: StockoutRow) => `${dayWords(r.startedAt)} → ${r.endedAt ? dayWords(r.endedAt) : 'now'}`
export const daysWords = (d: number) => (d < 1 ? 'under a day' : plural(Math.round(d), 'day'))
export const paceWords = (v: number) => `${v.toLocaleString('en-GB', { maximumFractionDigits: 1 })} / day`

/** The phone card's line: "IT-MAIN · 2 Dec → 8 Dec · 6 d". */
export const stockoutLine = (r: StockoutRow) => `${r.warehouse} · ${outWords(r)} · ${Math.round(r.days)} d`

/* ── Slow movers ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface ApiSlowMover {
  id: string
  sku: string
  name: string | null
  abcClass: string | null
  totalStock: number
  unitCostCents: number | null
  capitalTiedUpCents: number
  lastMovementAt: string | null
  daysSinceLastMovement: number | null
  bucket: 'DORMANT' | 'SLOW' | 'OK'
}
export interface SlowAnswer { totals?: unknown; rows: ApiSlowMover[] }
export interface KpisAnswer { totalStockValue?: number | null }

export interface SlowRow {
  id: string
  sku: string
  title: string
  abc: string | null
  units: number
  /** Cents a unit; null = no cost known. */
  unitCost: number | null
  /** Cents; null = no cost known (the read says 0). */
  capital: number | null
  /** Days since the last stock movement; null = never moved. */
  days: number | null
  group: SlowGroup
}

export const GROUP_WORDS: Record<SlowGroup, string> = { dormant: 'Dormant', slow: 'Slow', idle: 'Idle' }

export function slowRows(items: readonly ApiSlowMover[]): SlowRow[] {
  return items.map((r) => ({
    id: r.id,
    sku: r.sku,
    title: r.name?.trim() || r.sku,
    abc: r.abcClass,
    units: r.totalStock,
    unitCost: r.unitCostCents ?? null,
    capital: r.unitCostCents == null ? null : r.capitalTiedUpCents,
    days: r.daysSinceLastMovement,
    group: r.bucket === 'DORMANT' ? 'dormant' : r.bucket === 'SLOW' ? 'slow' : 'idle',
  }))
}

/** The rows the filters keep: not moved for at least `idle` days (never moved counts), most capital first. */
export function filterSlow(rows: readonly SlowRow[], p: InsightsParams): SlowRow[] {
  const q = p.q.toLowerCase()
  return rows
    .filter((r) => r.days == null || r.days >= p.idle)
    .filter((r) => !p.group.length || p.group.includes(r.group))
    .filter((r) => !q || r.sku.toLowerCase().includes(q) || r.title.toLowerCase().includes(q))
    .sort((a, b) => (b.capital ?? -1) - (a.capital ?? -1) || (b.days ?? 1e9) - (a.days ?? 1e9))
}

export interface SlowTiles { dormant: number; dormantCapital: Known; slow: number; slowCapital: Known; capital: Known; share: number | null; stockValueCents: number | null }

export function slowTiles(rows: readonly SlowRow[], stockValue: number | null | undefined): SlowTiles {
  const dormant = rows.filter((r) => r.group === 'dormant')
  const slow = rows.filter((r) => r.group === 'slow')
  const capital = known([...dormant, ...slow].map((r) => r.capital))
  const stockValueCents = stockValue != null && Number.isFinite(stockValue) ? Math.round(stockValue * 100) : null
  return {
    dormant: dormant.length,
    dormantCapital: known(dormant.map((r) => r.capital)),
    slow: slow.length,
    slowCapital: known(slow.map((r) => r.capital)),
    capital,
    share: capital.cents != null && stockValueCents ? Math.round((capital.cents / stockValueCents) * 1000) / 10 : null,
    stockValueCents,
  }
}

export interface AgeBuckets { total: number; over30: number; parts: { id: string; label: string; units: number; share: number }[] }

/** Own units by days since the last movement (never moved counts as over 180 d). */
export function ageBuckets(rows: readonly SlowRow[]): AgeBuckets {
  const defs = [
    { id: 'd60', label: '30–60 d', min: 30, max: 60 },
    { id: 'd90', label: '60–90 d', min: 60, max: 90 },
    { id: 'd180', label: '90–180 d', min: 90, max: 180 },
    { id: 'over', label: 'Over 180 d', min: 180, max: Infinity },
  ]
  const total = rows.reduce((a, r) => a + r.units, 0)
  const units = defs.map((d) => rows.filter((r) => { const x = r.days ?? Infinity; return x >= d.min && (x < d.max || d.max === Infinity) }).reduce((a, r) => a + r.units, 0))
  const over30 = units.reduce((a, v) => a + v, 0)
  return {
    total,
    over30,
    parts: defs.map((d, i) => ({ id: d.id, label: d.label, units: units[i]!, share: over30 ? Math.round((units[i]! / over30) * 100) : 0 })),
  }
}

export const lastMoveWords = (d: number | null) => (d == null ? 'never' : `${n(d)} d`)

/* ── Write-offs ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The write-off reasons kept for the accountant, with their Italian fiscal names (Owner O5 keeps those). */
export const WRITE_OFF_REASONS = [
  { id: 'DAMAGE', label: 'Damage', fiscal: 'danneggiamento' },
  { id: 'DETERIORATION', label: 'Deterioration', fiscal: 'deterioramento' },
  { id: 'SCRAP', label: 'Scrap', fiscal: 'rottamazione' },
  { id: 'THEFT', label: 'Theft', fiscal: 'furto' },
  { id: 'DESTRUCTION', label: 'Destruction', fiscal: 'distruzione' },
] as const
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number]['id']
export const DEFAULT_WRITE_OFF_REASON: WriteOffReason = 'DETERIORATION'
export const reasonLabel = (id: string) => {
  const r = WRITE_OFF_REASONS.find((x) => x.id === id)
  return r ? `${r.label} (${r.fiscal})` : 'No reason given'
}

export interface ApiMovement { id: string; change: number; notes?: string | null; reason: string; createdAt: string }
export interface MovementsAnswer { movements: ApiMovement[]; nextCursor?: string | null; total?: number }

export interface ReasonBar { id: string; label: string; units: number }

/** Units written off per reason ("[PICK]" at the note's start), biggest first. */
export function writeOffByReason(moves: readonly ApiMovement[]): { units: number; bars: ReasonBar[] } {
  const by = new Map<string, number>()
  let units = 0
  for (const m of moves) {
    if (m.reason !== 'WRITE_OFF' || !(m.change < 0)) continue
    const pick = /^\s*\[([A-Z_]+)\]/.exec(m.notes ?? '')?.[1] ?? ''
    const id = WRITE_OFF_REASONS.some((r) => r.id === pick) ? pick : 'OTHER'
    by.set(id, (by.get(id) ?? 0) + -m.change)
    units += -m.change
  }
  const bars = [...by.entries()].map(([id, u]) => ({ id, label: reasonLabel(id), units: u })).sort((a, b) => b.units - a.units)
  return { units, bars }
}

/** The first day of a window of `days` ending today: `from=YYYY-MM-DD` (both ends inclusive). */
export const windowFrom = (days: number, now: number) => isoDay(now - (days - 1) * DAY)

/* ── The write-off write ───────────────────────────────────────────────────────────────────────────────────────────── */

export interface ApiLevel { quantity: number; reserved: number; available: number; location: { id: string; code: string; name: string; type: string; isActive?: boolean } }
export interface ProductStockAnswer { stockLevels?: ApiLevel[] }

export interface WriteOffPlace { locationId: string; code: string; onHand: number; reserved: number; free: number }

/**
 * The own warehouses a write-off may take units from: WAREHOUSE levels with units on hand, the default IT-MAIN first,
 * then the most units. Amazon FBA, Shopify and every other channel location are never offered (Owner O8).
 */
export function writeOffPlaces(levels: readonly ApiLevel[]): WriteOffPlace[] {
  return levels
    .filter((l) => l.location.type === 'WAREHOUSE' && l.location.isActive !== false && l.quantity > 0)
    .map((l) => ({ locationId: l.location.id, code: l.location.code, onHand: l.quantity, reserved: l.reserved, free: Math.max(0, l.quantity - l.reserved) }))
    .sort((a, b) => Number(b.code === 'IT-MAIN') - Number(a.code === 'IT-MAIN') || b.onHand - a.onHand)
}

/** Why the Write off button waits, or null when it may go. */
export function writeOffHeld(place: WriteOffPlace | null, units: number | null): string | null {
  if (!place) return 'Pick the warehouse.'
  if (units == null || units < 1) return 'Type the units: a whole number of 1 or more.'
  if (units > place.free) return place.reserved > 0 ? `Only ${n(place.free)} free at ${place.code} (${n(place.reserved)} reserved).` : `Only ${plural(place.onHand, 'unit')} on hand at ${place.code}.`
  return null
}

/** The write: the level set to on hand − units, only while it is still the on hand seen (409 STALE_ON_HAND if not). */
export function writeOffBody(productId: string, place: WriteOffPlace, units: number, reason: WriteOffReason, note: string): CountBody {
  const text = note.trim()
  return { productId, locationId: place.locationId, value: place.onHand - units, expected: place.onHand, reason: 'WRITE_OFF', notes: text ? `[${reason}] ${text}` : `[${reason}]` }
}

/** The slot of one write-off (lib/command-key): one key per press, a resend after a lost answer reuses it. */
export const writeOffKey = (productId: string, locationId: string) => `stock-write-off:${productId}:${locationId}`
