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
 *     marginBy(rows, by)            where the margin went, by warehouse or by brand (`?by=brand`)
 *
 *   Slow movers (GET …/replenishment/slow-movers?bucket=ALL&minDays=30 — own warehouses, last MOVEMENT, not last sale)
 *     slowRows(items) / filterSlow  Dormant (no movement in 180 d, or never) · Slow (90–180 d) · Idle (under 90 d,
 *                                   only when "No movement in" is set below 90 d)
 *     slowTiles(rows, stockValue)   Dormant · Slow · Capital tied up (and its share of the stock value at cost price)
 *     ageBuckets(rows)              own units by days since the last movement: 30–60 · 60–90 · 90–180 · over 180
 *
 *   Write-offs  (GET /stock/write-offs?from=…: summed on the server)
 *     writeOffBars(answer)          pieces per reason (the Italian fiscal words beside it) with their value, biggest first
 *     writeOffNote(answer)          how sure the value is: pieces at today's cost, pieces without any cost
 *     writeOffWhy(row)              why a slow mover has no "Write off…" (Amazon FBA only, no own shelf), or null
 *     writeOffTargets(rows)         the own shelves the write-off can take from (Adjust's targets, StockBulk)
 *     binWords / writeOffFacts      "bin A-03-2 (9)" and the unit cost, beside each shelf in the dialog
 */
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { toParams, type SearchInput } from '../../_area/window/windowParam'
import { whenInSentence, type WhenOptions } from '../../_lib/whenWords'
import type { BulkTarget, WriteOffFacts } from '../_overview/bulkModel'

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

export const MARGIN_SPLITS = ['warehouse', 'brand'] as const
export type MarginSplit = (typeof MARGIN_SPLITS)[number]

export interface InsightsParams {
  view: InsightsView
  /** Stockouts: the window in days (events that started in it). */
  window: number
  status: string[]
  location: string[]
  /** Brands (NO_BRAND = products without one). */
  brand: string[]
  found: string[]
  /** "Where the margin went": the bars. */
  by: MarginSplit
  q: string
  /** Slow movers: the groups shown ([] = Dormant and Slow and, below 90 d, Idle). */
  group: string[]
  /** Slow movers: "No movement in" at least this many days. */
  idle: number
  /** Slow movers: only what somebody marked for write-off. */
  marked: boolean
  /** Write-offs: the window in days. */
  woWindow: number
  page: number
  pageSize: number
}

export const DEFAULT_INSIGHTS: InsightsParams = {
  view: 'stockouts', window: 90, status: [], location: [], brand: [], found: [], by: 'warehouse', q: '', group: [], idle: 90, marked: false, woWindow: 365, page: 1, pageSize: DEFAULT_PAGE_SIZE,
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
    brand: list(p.get('brand')),
    found: pick(p.get('found'), FOUND_BY),
    by: p.get('by') === 'brand' ? 'brand' : 'warehouse',
    q: (p.get('q') ?? '').trim(),
    group: pick(p.get('group'), SLOW_GROUPS),
    idle: oneOf(p.get('idle'), IDLE_DAYS, DEFAULT_INSIGHTS.idle),
    marked: p.get('marked') === '1',
    woWindow: oneOf(p.get('woWindow'), WINDOWS, DEFAULT_INSIGHTS.woWindow),
    page: positive(p.get('page'), 1),
    pageSize: oneOf(p.get('pageSize'), PAGE_SIZES, DEFAULT_PAGE_SIZE),
  }
}

const OWN_KEYS = ['view', 'window', 'status', 'location', 'brand', 'found', 'by', 'q', 'group', 'idle', 'marked', 'woWindow', 'page', 'pageSize'] as const

export function serializeInsightsParams(s: InsightsParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  const d = DEFAULT_INSIGHTS
  if (s.view !== d.view) p.set('view', s.view)
  if (s.window !== d.window) p.set('window', String(s.window))
  if (s.status.length) p.set('status', s.status.join(','))
  if (s.location.length) p.set('location', s.location.join(','))
  if (s.brand.length) p.set('brand', s.brand.join(','))
  if (s.found.length) p.set('found', s.found.join(','))
  if (s.by !== d.by) p.set('by', s.by)
  if (s.q) p.set('q', s.q)
  if (s.group.length) p.set('group', s.group.join(','))
  if (s.idle !== d.idle) p.set('idle', String(s.idle))
  if (s.marked) p.set('marked', '1')
  if (s.woWindow !== d.woWindow) p.set('woWindow', String(s.woWindow))
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== d.pageSize) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

/** The filters on in the view shown (the count beside Clear). */
export function filtersOn(s: InsightsParams): number {
  if (s.view === 'stockouts') return [s.q, s.status.length, s.location.length, s.brand.length, s.found.length].filter(Boolean).length
  if (s.view === 'slow-movers') return [s.q, s.group.length, s.idle !== DEFAULT_INSIGHTS.idle, s.marked].filter(Boolean).length
  return 0
}

export function cleared(s: InsightsParams): InsightsParams {
  return { ...s, q: '', status: [], location: [], brand: [], found: [], group: [], idle: DEFAULT_INSIGHTS.idle, marked: false, page: 1 }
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
  /** The product's brand, or its family's (absent from an older API). */
  brand?: string | null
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
  /** null = the product has none. */
  brand: string | null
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
      brand: e.brand?.trim() || null,
    }
  })
}

/** The Brand filter's value for a product without a brand. */
export const NO_BRAND = '(none)'
export const brandKey = (r: Pick<StockoutRow, 'brand'>): string => r.brand ?? NO_BRAND
export const brandWords = (key: string): string => (key === NO_BRAND ? 'No brand' : key)
/** The brands of the window, A to Z; "No brand" last. */
export function stockoutBrands(rows: readonly StockoutRow[]): Array<{ value: string; label: string }> {
  return [...new Set(rows.map(brandKey))].sort((a, b) => Number(a === NO_BRAND) - Number(b === NO_BRAND) || a.localeCompare(b)).map((value) => ({ value, label: brandWords(value) }))
}

export const FOUND_WORDS: Record<string, string> = { cron: 'Sweep', movement: 'Movement', manual: 'Manual' }
export const foundWords = (v: string) => FOUND_WORDS[v] ?? v

export function filterStockouts(rows: readonly StockoutRow[], p: InsightsParams): StockoutRow[] {
  const q = p.q.toLowerCase()
  return rows
    .filter((r) => !p.status.length || p.status.includes(r.open ? 'open' : 'closed'))
    .filter((r) => !p.location.length || p.location.includes(r.locationId))
    .filter((r) => !p.brand.length || p.brand.includes(brandKey(r)))
    .filter((r) => !p.found.length || p.found.includes(r.foundBy))
    .filter((r) => !q || r.sku.toLowerCase().includes(q))
    .sort((a, b) => (b.lostMargin ?? -1) - (a.lostMargin ?? -1) || b.days - a.days)
}

/** A sum of the known amounts, and how many rows did not know theirs. */
/** `hidden`: the server kept the numbers back; `unknown`: nobody knows them. */
export interface Known { cents: number | null; unknown: number; hidden?: true }
function known(values: readonly (number | null | undefined)[]): Known {
  if (values.some(isHidden)) return { cents: null, unknown: 0, hidden: true }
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
  if (k.hidden) return 'hidden for you'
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

/** Lost margin per warehouse or per brand, biggest first; one whose margin is not known says "—". */
export function marginBy(rows: readonly StockoutRow[], by: MarginSplit): MarginBar[] {
  const bars = new Map<string, MarginBar>()
  for (const r of rows) {
    const id = by === 'brand' ? brandKey(r) : r.locationId
    const bar = bars.get(id) ?? { id, label: by === 'brand' ? brandWords(id) : r.warehouse, cents: null, stockouts: 0 }
    bar.stockouts += 1
    if (r.lostMargin != null) bar.cents = (bar.cents ?? 0) + r.lostMargin
    bars.set(id, bar)
  }
  return [...bars.values()].sort((a, b) => (b.cents ?? -1) - (a.cents ?? -1) || b.stockouts - a.stockouts || a.label.localeCompare(b.label))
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
  /** null = no cost known. */
  capitalTiedUpCents: number | null
  lastMovementAt: string | null
  daysSinceLastMovement: number | null
  bucket: 'DORMANT' | 'SLOW' | 'OK'
  /** The own warehouse shelves that hold some. */
  shelves?: Shelf[]
  /** What Amazon holds: read only. */
  fbaUnits?: number
}
export interface Shelf { levelId: string; locationId: string; code: string; onHand: number; reserved: number; bins: Array<{ code: string; units: number }> }
export interface SlowAnswer { totals?: { allUnits?: number }; rows: ApiSlowMover[] }
export interface KpisAnswer { totalStockValue?: number | null }

/** What somebody marked for write-off (GET /stock/write-off-marks): a note, no stock is booked. */
export interface WriteOffMark { productId: string; at: string; by: string | null; reason: string | null }
/** "marked Today 09:20 by Anna Rossi · mould". */
export const markWords = (m: WriteOffMark, when: WhenOptions = {}): string => [`marked ${whenInSentence(m.at, when)}${m.by ? ` by ${m.by}` : ''}`, m.reason].filter(Boolean).join(' · ')

export interface SlowRow {
  id: string
  sku: string
  title: string
  abc: string | null
  units: number
  /** Cents a unit; null = no cost known. */
  unitCost: number | null
  /** Cents; null = no cost known. */
  capital: number | null
  /** Days since the last stock movement; null = never moved. */
  days: number | null
  group: SlowGroup
  shelves: Shelf[]
  fba: number
  mark: WriteOffMark | null
}

export const GROUP_WORDS: Record<SlowGroup, string> = { dormant: 'Dormant', slow: 'Slow', idle: 'Idle' }

export function slowRows(items: readonly ApiSlowMover[], marks: readonly WriteOffMark[] = []): SlowRow[] {
  const markOf = new Map(marks.map((m) => [m.productId, m]))
  return items.map((r) => ({
    id: r.id,
    sku: r.sku,
    title: r.name?.trim() || r.sku,
    abc: r.abcClass,
    units: r.totalStock,
    unitCost: r.unitCostCents ?? null,
    capital: r.capitalTiedUpCents,
    days: r.daysSinceLastMovement,
    group: r.bucket === 'DORMANT' ? 'dormant' : r.bucket === 'SLOW' ? 'slow' : 'idle',
    shelves: r.shelves ?? [],
    fba: r.fbaUnits ?? 0,
    mark: markOf.get(r.id) ?? null,
  }))
}

/** The rows the filters keep: not moved for at least `idle` days (never moved counts), most capital first. */
export function filterSlow(rows: readonly SlowRow[], p: InsightsParams): SlowRow[] {
  const q = p.q.toLowerCase()
  return rows
    .filter((r) => r.days == null || r.days >= p.idle)
    .filter((r) => !p.group.length || p.group.includes(r.group))
    .filter((r) => !p.marked || !!r.mark)
    .filter((r) => !q || r.sku.toLowerCase().includes(q) || r.title.toLowerCase().includes(q))
    .sort((a, b) => (b.capital ?? -1) - (a.capital ?? -1) || (b.days ?? 1e9) - (a.days ?? 1e9))
}

/** A press on the tile "Marked for write-off": every marked one (so no group, and the fewest days); a second press puts the list back. */
export const toggleMarked = (s: InsightsParams): InsightsParams =>
  (s.marked ? { ...s, marked: false, idle: DEFAULT_INSIGHTS.idle, page: 1 } : { ...s, marked: true, group: [], idle: IDLE_DAYS[0], page: 1 })

export interface SlowTiles { dormant: number; dormantCapital: Known; slow: number; slowCapital: Known; capital: Known; share: number | null; stockValueCents: number | null }

/** `share` only when the capital fits in the stock value: a product with an average cost but no cost price counts in the
 *  capital and not in that value, and a share over 100 % says nothing. */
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
    share: capital.cents != null && stockValueCents && capital.cents <= stockValueCents ? Math.round((capital.cents / stockValueCents) * 1000) / 10 : null,
    stockValueCents,
  }
}

export interface AgeBuckets { total: number; over30: number; parts: { id: string; label: string; units: number; share: number }[] }

export const withoutCostWords = (k: Known): string => (k.unknown ? ` · ${n(k.unknown)} without a cost` : '')
/** "€412 tied up", and how many products the sum misses: "€412 tied up · 2 without a cost". */
export const tiedUpWords = (k: Known, euros: (cents: number | null) => string): string => k.hidden ? 'value hidden' : `${euros(k.cents)} tied up${withoutCostWords(k)}`

/** Own units by days since the last movement (never moved counts as over 180 d). `allUnits` = moved or not. */
export function ageBuckets(rows: readonly SlowRow[], allUnits?: number): AgeBuckets {
  const defs = [
    { id: 'd60', label: '30–60 d', min: 30, max: 60 },
    { id: 'd90', label: '60–90 d', min: 60, max: 90 },
    { id: 'd180', label: '90–180 d', min: 90, max: 180 },
    { id: 'over', label: 'Over 180 d', min: 180, max: Infinity },
  ]
  const total = allUnits ?? rows.reduce((a, r) => a + r.units, 0)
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
export const reasonLabel = (id: string) => {
  if (id === 'LOST') return 'Lost between two warehouses'
  const r = WRITE_OFF_REASONS.find((x) => x.id === id)
  return r ? `${r.label} (${r.fiscal})` : 'No reason given'
}

/** One reason, summed on the server. `valueCents` absent = this person may not see costs; null = no piece of it has a cost. */
export interface WriteOffReason { id: string; units: number; valueCents?: number | null; unitsAtToday: number; unitsWithoutCost: number }
export interface WriteOffsAnswer { from: string; costs: boolean; units: number; valueCents?: number | null; unitsAtToday: number; unitsWithoutCost: number; reasons: WriteOffReason[] }

export interface ReasonBar { id: string; label: string; units: number; cents: number | null | undefined }

/** Pieces per reason, biggest first, each with what they were worth. */
export const writeOffBars = (a: WriteOffsAnswer): ReasonBar[] => a.reasons.map((r) => ({ id: r.id, label: reasonLabel(r.id), units: r.units, cents: a.costs ? r.valueCents : undefined }))

/** The line under the sum: what it is made of, and what is missing in it. */
export function writeOffNote(a: Pick<WriteOffsAnswer, 'units' | 'unitsAtToday' | 'unitsWithoutCost'>): string {
  if (a.units === 0) return 'Nothing was written off in these days.'
  if (a.unitsWithoutCost === a.units) return 'No cost is known for these products. Type the cost in the product sheet.'
  const parts = ['At cost, without VAT: the cost that was kept when the pieces left.']
  if (a.unitsAtToday) parts.push(`${plural(a.unitsAtToday, 'piece')} ${a.unitsAtToday === 1 ? 'has' : 'have'} none kept and ${a.unitsAtToday === 1 ? 'counts' : 'count'} at today’s cost.`)
  if (a.unitsWithoutCost) parts.push(`${plural(a.unitsWithoutCost, 'piece')} ${a.unitsWithoutCost === 1 ? 'has' : 'have'} no cost: not in the value.`)
  return parts.join(' ')
}

/** The first day of a window of `days` ending today: `from=YYYY-MM-DD` (both ends inclusive). */
export const windowFrom = (days: number, now: number) => isoDay(now - (days - 1) * DAY)

/** Why a slow mover has no "Write off…": only units on an own warehouse shelf can be written off here. */
export function writeOffWhy(r: Pick<SlowRow, 'shelves' | 'fba'>): { short: string; long: string } | null {
  if (r.shelves.length) return null
  return r.fba > 0
    ? { short: 'Amazon FBA only', long: 'Amazon holds these units: an Amazon FBA quantity is never changed here.' }
    : { short: 'Not on an own shelf', long: 'No own warehouse shelf holds this product: there is nothing to write off.' }
}

/** Adjust's targets: every own shelf of the rows (the dialog has the person pick one where there are more). */
export function writeOffTargets(rows: readonly SlowRow[]): BulkTarget[] {
  return rows.flatMap((r) => r.shelves.map((h) => ({
    id: `${r.id}:${h.locationId}`, productId: r.id, sku: r.sku, locationId: h.locationId, locationCode: h.code, levelId: h.levelId,
    onHand: h.onHand, reserved: h.reserved, free: Math.max(0, h.onHand - h.reserved), levelReorderAt: null, reorderAt: null,
  })))
}

/** "bin A-03-2 (9)" / "bins A-03-2 (6), B-01 (3)"; none → "no bin". */
export function binWords(bins: Shelf['bins']): string {
  if (!bins.length) return 'no bin'
  return `${bins.length === 1 ? 'bin' : 'bins'} ${bins.map((b) => `${b.code} (${b.units})`).join(', ')}`
}

export function writeOffFacts(rows: readonly SlowRow[]): (t: BulkTarget) => WriteOffFacts {
  const by = new Map(rows.map((r) => [r.id, r]))
  return (t) => {
    const row = by.get(t.productId)
    return { bins: binWords(row?.shelves.find((h) => h.locationId === t.locationId)?.bins ?? []), unitCostCents: row?.unitCost ?? null }
  }
}
