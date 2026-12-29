/**
 * ISR v2 ST-11 — Stock › Valuation as pure functions (boards S10Valuation, S10bValuationHistory, S10ValuationPhone,
 * S10sValuationStates). No React: the tests import it in Node.
 *
 *   parseValuationParams / serializeValuationParams   the address is the state:
 *        ?view=now|turnover|as-of|layers|year-end  ?q= ?wh= ?brand=a,b ?noCost=1 ?page= ?pageSize=  (Value now)
 *        ?days=7|30|90|180|365 (Turnover) · ?asOf= ?awh= ?fba=1 ?aq= ?apage= (As of) · ?sku= ?lpage= (Cost layers) · ?year=
 *   valueRows(levels, wh)         own WAREHOUSE levels (GET /api/stock?every=1) → one row per product: on hand × unit cost
 *   valueTotals / byWarehouse     the tile, the "no cost yet" warning and the By warehouse panel (same rows, same basis)
 *   byBrand / brandOptions        the By brand panel and the Brand filter (GET /api/stock rows carry the brand, SK-4a)
 *   turnoverRows / channelItems   GET /api/stock/analytics/turnover: per product (fastest first) and sales by channel
 *   asOfLocationRows / gapLines   GET /api/stock/as-of: product × warehouse on a past day beside today; the gap check
 *   layerRows / layerTotals       GET /api/stock/cost-layers/:id: every layer, newest first
 *   yearEnd(raw, year, current)   GET /api/stock/year-end-valuation: a saved snapshot, today's live numbers, or missing
 *
 * Money: the unit cost is the product's cost (`costPrice`), the same cost the Overview's "Value at cost" uses. A product
 * with no cost has no value ("—", with the reason), never €0 (S10s).
 */
import { channelLabel } from '@nexus/shared/channel-label'
import { toParams, type SearchInput } from '../../_area/window/windowParam'
import { centsWords, moneyWords } from '../../_lib/money'
import { clockWords } from '../../_lib/whenWords'
import { pastValueFile, type PastCostOf } from '../_lib/pastValue'
import { todayIn } from '../_movements/movementsModel'

// ── The address ──

export const VALUATION_VIEWS = ['now', 'turnover', 'as-of', 'layers', 'year-end'] as const
export type ValuationView = (typeof VALUATION_VIEWS)[number]
export const VIEW_WORDS: Record<ValuationView, string> = {
  now: 'Value now', turnover: 'Turnover', 'as-of': 'As of a date', layers: 'Cost layers', 'year-end': 'Year-end',
}
/** S10 draws Value now and Turnover on one page; S10b draws As of, Cost layers and Year-end on the History page. */
export type ValuationGroup = 'value' | 'history'
export const viewGroup = (v: ValuationView): ValuationGroup => (v === 'now' || v === 'turnover' ? 'value' : 'history')

export const TURNOVER_DAYS = [7, 30, 90, 180, 365] as const
export const DEFAULT_DAYS = 365
export const PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50

export interface ValuationParams {
  view: ValuationView
  /** Value now: search SKU or name; a warehouse code ('' = all own); only the products with no cost. */
  q: string
  wh: string
  /** Brands picked (NO_BRAND = products with none); [] = every brand. */
  brand: string[]
  noCost: boolean
  page: number
  pageSize: number
  /** Turnover window in days. */
  days: number
  /** As of: the day (YYYY-MM-DD; '' = the end of last month), a warehouse code, FBA apart, search, page. */
  asOf: string
  awh: string
  fba: boolean
  aq: string
  apage: number
  /** Cost layers: the product's SKU and the page. */
  sku: string
  lpage: number
  /** Year-end: the year (0 = last year). */
  year: number
}

export const DEFAULT_VALUATION_PARAMS: ValuationParams = {
  view: 'now', q: '', wh: '', brand: [], noCost: false, page: 1, pageSize: DEFAULT_PAGE_SIZE, days: DEFAULT_DAYS,
  asOf: '', awh: '', fba: false, aq: '', apage: 1, sku: '', lpage: 1, year: 0,
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
function day(v: string | null): string {
  const t = (v ?? '').trim()
  if (!DAY.test(t)) return ''
  const d = new Date(`${t}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : ''
}
function positive(v: string | null, fallback: number): number {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

export function parseValuationParams(search: SearchInput): ValuationParams {
  const p = toParams(search)
  const rawView = p.get('view') ?? ''
  const view = (VALUATION_VIEWS as readonly string[]).includes(rawView) ? (rawView as ValuationView) : rawView === 'history' ? 'as-of' : 'now'
  const pageSize = positive(p.get('pageSize'), DEFAULT_PAGE_SIZE)
  const days = positive(p.get('days'), DEFAULT_DAYS)
  const year = positive(p.get('year'), 0)
  const flag = (k: string) => p.get(k) === '1' || p.get(k) === 'true'
  return {
    view,
    q: (p.get('q') ?? '').trim(),
    wh: (p.get('wh') ?? '').trim(),
    brand: [...new Set((p.get('brand') ?? '').split(',').map((b) => b.trim()).filter(Boolean))],
    noCost: flag('noCost'),
    page: positive(p.get('page'), 1),
    pageSize: (PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_PAGE_SIZE,
    days: (TURNOVER_DAYS as readonly number[]).includes(days) ? days : DEFAULT_DAYS,
    asOf: day(p.get('asOf')),
    awh: (p.get('awh') ?? '').trim(),
    fba: flag('fba'),
    aq: (p.get('aq') ?? '').trim(),
    apage: positive(p.get('apage'), 1),
    sku: (p.get('sku') ?? '').trim(),
    lpage: positive(p.get('lpage'), 1),
    year: year >= 2000 && year <= 2999 ? year : 0,
  }
}

const OWN_KEYS = ['view', 'q', 'wh', 'brand', 'noCost', 'page', 'pageSize', 'days', 'asOf', 'awh', 'fba', 'aq', 'apage', 'sku', 'lpage', 'year'] as const

/** The query for `state` on top of `keep` (the product window's keys stay). Defaults left out; '' when empty. */
export function serializeValuationParams(state: ValuationParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  const d = DEFAULT_VALUATION_PARAMS
  if (state.view !== d.view) p.set('view', state.view)
  if (state.q) p.set('q', state.q)
  if (state.wh) p.set('wh', state.wh)
  if (state.brand.length) p.set('brand', state.brand.join(','))
  if (state.noCost) p.set('noCost', '1')
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== d.pageSize) p.set('pageSize', String(state.pageSize))
  if (state.days !== d.days) p.set('days', String(state.days))
  if (state.asOf) p.set('asOf', state.asOf)
  if (state.awh) p.set('awh', state.awh)
  if (state.fba) p.set('fba', '1')
  if (state.aq) p.set('aq', state.aq)
  if (state.apage > 1) p.set('apage', String(state.apage))
  if (state.sku) p.set('sku', state.sku)
  if (state.lpage > 1) p.set('lpage', String(state.lpage))
  if (state.year) p.set('year', String(state.year))
  return p.toString()
}

/** The end of last month (YYYY-MM-DD) from today (YYYY-MM-DD): the As of day when none is picked. */
export function defaultAsOf(today: string): string {
  const [y, m] = today.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, 0)).toISOString().slice(0, 10)
}

/** "30 Nov 2026". */
export function dayWords(iso: string, year = false): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}

const n = (v: number) => v.toLocaleString('en-GB')
/** What a warehouse or a brand is worth: when no unit in it has a cost, nobody knows (never €0.00). */
export const worthWords = (g: { units: number; noCost: number; value: number }): string =>
  (g.units !== 0 && g.noCost === g.units ? 'Not known' : moneyWords(g.value))

export const unitsWords = (u: number) => `${n(u)} ${Math.abs(u) === 1 ? 'unit' : 'units'}`

// ── Value now (S10) ──

export interface ApiLocation { id: string; code: string; name: string; type: string }
export interface ApiStockLevel {
  id: string
  quantity: number
  location: ApiLocation
  product: { id: string; sku: string; name: string; costPrice: number | string | null; thumbnailUrl?: string | null; images?: Array<{ url: string }>; brand?: string | null; isParent?: boolean; deleted?: boolean }
}
export interface StockLevelsAnswer { items: ApiStockLevel[]; total: number; page: number; pageSize: number; totalPages: number }

export interface ValueRow {
  id: string
  productId: string
  sku: string
  title: string
  thumbnailUrl: string | null
  /** The product's brand (its parent's when it has none); null = no brand. */
  brand: string | null
  /** Own on hand in the picked warehouse (or every own warehouse). */
  onHand: number
  /** The product's unit cost in €; null = no cost yet. */
  cost: number | null
  /** onHand × cost in €; null when the cost is not known. */
  value: number | null
  /** Share of the valued total, %; null without a value. */
  share: number | null
  /** The pieces lie in the warehouse, but no table of Stock has a row for them: the product is deleted, or it is a parent. */
  mark: ValueMark | null
}
export type ValueMark = 'Deleted' | 'Parent'

const money2 = (v: number) => Math.round(v * 100) / 100
function costOf(v: number | string | null | undefined): number | null {
  if (v == null || v === '') return null
  const c = Number(v)
  // A cost of 0 is a cost nobody filled in.
  return Number.isFinite(c) && c !== 0 ? c : null
}

/** One row per product from its own-warehouse levels (only `wh` when given); products with nothing on hand drop out. */
export function valueRows(levels: readonly ApiStockLevel[], wh = ''): ValueRow[] {
  const by = new Map<string, ValueRow>()
  for (const l of levels) {
    if (l.location.type !== 'WAREHOUSE' || (wh && l.location.code !== wh)) continue
    const p = l.product
    const row = by.get(p.id) ?? {
      id: p.id, productId: p.id, sku: p.sku, title: p.name, thumbnailUrl: p.thumbnailUrl ?? p.images?.[0]?.url ?? null,
      brand: p.brand?.trim() || null, onHand: 0, cost: costOf(p.costPrice), value: null, share: null, mark: p.deleted ? 'Deleted' : p.isParent ? 'Parent' : null,
    }
    row.onHand += l.quantity
    by.set(p.id, row)
  }
  const rows = [...by.values()].filter((r) => r.onHand !== 0)
  for (const r of rows) r.value = r.cost == null ? null : money2(r.onHand * r.cost)
  const total = rows.reduce((t, r) => t + (r.value ?? 0), 0)
  for (const r of rows) r.share = r.value == null || total <= 0 ? null : Math.round((r.value / total) * 1000) / 10
  return rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || b.onHand - a.onHand || a.sku.localeCompare(b.sku))
}

export function valueMatches(r: ValueRow, q: string): boolean {
  const t = q.trim().toLowerCase()
  return !t || r.sku.toLowerCase().includes(t) || r.title.toLowerCase().includes(t)
}

/** The Brand filter's value for a product with no brand. */
export const NO_BRAND = '(none)'
export const brandKey = (r: Pick<ValueRow, 'brand'>) => r.brand ?? NO_BRAND
export const brandLabel = (key: string) => (key === NO_BRAND ? 'No brand' : key)
export const brandMatches = (r: ValueRow, picked: readonly string[]) => picked.length === 0 || picked.includes(brandKey(r))

export interface BrandValue { key: string; label: string; units: number; value: number; noCost: number; products: number }

/** The By brand panel: value at cost per brand of the rows given (the picked warehouse's), biggest first; no-cost units
 * are counted, not valued. "No brand" sorts last among equals. */
export function byBrand(rows: readonly ValueRow[]): BrandValue[] {
  const by = new Map<string, BrandValue>()
  for (const r of rows) {
    const key = brandKey(r)
    const b = by.get(key) ?? { key, label: brandLabel(key), units: 0, value: 0, noCost: 0, products: 0 }
    b.units += r.onHand
    b.products += 1
    if (r.value == null) b.noCost += r.onHand
    else b.value += r.value
    by.set(key, b)
  }
  return [...by.values()].map((b) => ({ ...b, value: money2(b.value) }))
    .sort((a, b) => b.value - a.value || Number(a.key === NO_BRAND) - Number(b.key === NO_BRAND) || a.label.localeCompare(b.label))
}

/** The Brand filter's options: every brand of the rows, A → Z, "No brand" last. */
export function brandOptions(rows: readonly ValueRow[]): Array<{ value: string; label: string }> {
  const keys = [...new Set(rows.map(brandKey))]
  return keys.sort((a, b) => Number(a === NO_BRAND) - Number(b === NO_BRAND) || a.localeCompare(b)).map((k) => ({ value: k, label: brandLabel(k) }))
}

export interface ValueTotals { units: number; value: number; products: number; noCost: number; noCostUnits: number; /** Of the units: on a parent, on a deleted product. */ onParents: number; onDeleted: number }

export function valueTotals(rows: readonly ValueRow[]): ValueTotals {
  const out: ValueTotals = { units: 0, value: 0, products: rows.length, noCost: 0, noCostUnits: 0, onParents: 0, onDeleted: 0 }
  for (const r of rows) {
    out.units += r.onHand
    if (r.mark === 'Parent') out.onParents += r.onHand
    else if (r.mark === 'Deleted') out.onDeleted += r.onHand
    if (r.value == null) { out.noCost++; out.noCostUnits += r.onHand } else out.value += r.value
  }
  out.value = money2(out.value)
  return out
}

/** " · 7 units on a parent · 3 units on a deleted product"; '' when every unit stands on a product that is sold. */
export const markedWords = (t: Pick<ValueTotals, 'onParents' | 'onDeleted'>): string =>
  `${t.onParents ? ` · ${unitsWords(t.onParents)} on a parent` : ''}${t.onDeleted ? ` · ${unitsWords(t.onDeleted)} on a deleted product` : ''}`

export interface WarehouseValue { code: string; name: string; units: number; value: number; noCost: number }

/** The By warehouse panel: own warehouses with units, by value (no-cost units counted, not valued). */
export function byWarehouse(levels: readonly ApiStockLevel[]): WarehouseValue[] {
  const by = new Map<string, WarehouseValue>()
  for (const l of levels) {
    if (l.location.type !== 'WAREHOUSE') continue
    const w = by.get(l.location.code) ?? { code: l.location.code, name: l.location.name, units: 0, value: 0, noCost: 0 }
    w.units += l.quantity
    const c = costOf(l.product.costPrice)
    if (c == null) { if (l.quantity !== 0) w.noCost += l.quantity } else w.value += l.quantity * c
    by.set(w.code, w)
  }
  return [...by.values()].filter((w) => w.units !== 0).map((w) => ({ ...w, value: money2(w.value) })).sort((a, b) => b.value - a.value || a.code.localeCompare(b.code))
}

/** The warehouse codes the filter offers (own warehouses that hold a level), sorted. */
export function warehouseCodes(levels: readonly ApiStockLevel[]): string[] {
  return [...new Set(levels.filter((l) => l.location.type === 'WAREHOUSE').map((l) => l.location.code))].sort()
}

// ── Turnover (S10, lower half) ──

export interface TurnoverProduct {
  productId: string
  sku: string
  name: string
  thumbnailUrl: string | null
  unitsSold: number
  revenueCents: number
  costPriceCents: number
  totalStock: number
  currentInventoryValueCents: number
  cogsCents: number
  turnoverRatio: number | null
  daysOfInventory: number | null
  /** ST-11b — units at Amazon FBA, and the turnover with the same scope as COGS (own warehouses + Amazon FBA). */
  fbaStock?: number
  allInventoryValueCents?: number
  allTurnoverRatio?: number | null
  allDaysOfInventory?: number | null
}
export interface TurnoverChannel { channel: string; marketplace: string; units: number; revenueCents: number; orders: number }
export interface TurnoverAnswer {
  windowDays: number
  windowStart: string
  overall: {
    unitsSold: number; cogsCents: number; currentInventoryValueCents: number; turnoverRatio: number | null; daysOfInventory: number | null; productsTracked: number
    /** ST-11b — COGS counts every channel (Amazon FBA sales too), so the turnover we show divides by own + Amazon FBA stock. */
    fbaUnits?: number; allInventoryValueCents?: number; allTurnoverRatio?: number | null; allDaysOfInventory?: number | null
  }
  byProduct: TurnoverProduct[]
  byChannel: TurnoverChannel[]
}

export interface TurnoverRow {
  id: string
  productId: string
  sku: string
  title: string
  thumbnailUrl: string | null
  ratio: number | null
  doh: number | null
  unitsSold: number
  /** Why there is no turnover ("no cost", "no stock"), when there is none. */
  why: string | null
}

/**
 * Products that sold or hold stock in the window, fastest first; a product with no turnover last, with the reason.
 * One scope (ST-11b): units sold on every channel ÷ own warehouses + Amazon FBA at cost — never all sales over own
 * stock only, which overstates turnover for a product Amazon ships.
 */
export function turnoverRows(products: readonly TurnoverProduct[]): TurnoverRow[] {
  return products
    .filter((p) => p.unitsSold > 0 || p.totalStock + (p.fbaStock ?? 0) > 0)
    .map((p) => {
      const ratio = p.allTurnoverRatio ?? null
      const stock = p.totalStock + (p.fbaStock ?? 0)
      return {
        id: p.productId, productId: p.productId, sku: p.sku, title: p.name, thumbnailUrl: p.thumbnailUrl,
        ratio, doh: p.allDaysOfInventory ?? null, unitsSold: p.unitsSold,
        why: ratio != null ? null : p.costPriceCents <= 0 ? 'No cost yet: turnover needs the stock’s value.' : stock <= 0 ? 'No stock now, own or at Amazon: sold out, nothing to turn.' : 'Nothing sold in this window.',
      }
    })
    .sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || a.sku.localeCompare(b.sku))
}

/** "9.4×"; null → "—". */
export const ratioWords = (r: number | null | undefined) => (r == null ? '—' : `${r.toLocaleString('en-GB', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}×`)
/** "39 d"; null → "—"; the server caps at 9999. */
export const dohWords = (d: number | null | undefined) => (d == null ? '—' : d >= 9999 ? '9999+ d' : `${n(d)} d`)
/** Days on hand above half a year read amber (slow); the word stays beside the colour. */
export const dohSlow = (d: number | null | undefined) => d != null && d > 180

/** "Amazon IT", "Shopify" (a market-wide channel by its name alone). */
export function channelWords(c: Pick<TurnoverChannel, 'channel' | 'marketplace'>): string {
  const m = (c.marketplace ?? '').trim().toUpperCase()
  const name = channelLabel(c.channel)
  return !m || m === 'GLOBAL' || m === 'DEFAULT' ? name : `${name} ${m}`
}

export function channelTotals(rows: readonly TurnoverChannel[]): Array<TurnoverChannel & { id: string; label: string }> {
  return [...rows].map((c) => ({ ...c, id: `${c.channel}_${c.marketplace}`, label: channelWords(c) })).sort((a, b) => b.revenueCents - a.revenueCents)
}

// ── As of a date (S10b) ──

export interface AsOfLocation { locationId: string; code: string; name: string; type: string; onHand: number }
export interface AsOfItem { productId: string; sku: string | null; name: string | null; onHand: number; exact: boolean; locations?: AsOfLocation[]; /** The cost of one piece on that day. */ cost?: PastCostOf }
export interface AsOfGap { productId: string; sku: string | null; levels?: Array<{ code: string; type?: string; quantity: number; ledgerSum: number; unexplained: number }> }
export interface AsOfAnswer { date: string; asOf: string; items: AsOfItem[]; gaps: { count: number; products: AsOfGap[] }; nextCursor: string | null }

export interface AsOfLocRow {
  id: string
  productId: string
  sku: string
  title: string
  code: string
  /** Amazon's number (read only, never valued or added). */
  fba: boolean
  then: number
  now: number | null
  exact: boolean
  /** The cost of one piece on that day; undefined at Amazon: its number is never valued here. */
  cost: PastCostOf
}

/** One row per product × location on the day, beside today's number at the same location. */
export function asOfLocationRows(then: readonly AsOfItem[], now: readonly AsOfItem[] | null): AsOfLocRow[] {
  const today = new Map<string, number>()
  for (const i of now ?? []) for (const l of i.locations ?? []) today.set(`${i.productId}:${l.locationId}`, l.onHand)
  const out: AsOfLocRow[] = []
  for (const i of then) {
    for (const l of i.locations ?? []) {
      const id = `${i.productId}:${l.locationId}`
      out.push({
        id, productId: i.productId, sku: i.sku ?? '—', title: i.name ?? 'Product no longer in the catalog', code: l.code,
        fba: l.type === 'AMAZON_FBA', then: l.onHand, now: now ? today.get(id) ?? 0 : null, exact: i.exact,
        cost: l.type === 'AMAZON_FBA' ? undefined : i.cost,
      })
    }
  }
  return out.sort((a, b) => Number(a.fba) - Number(b.fba) || a.sku.localeCompare(b.sku) || a.code.localeCompare(b.code))
}

export function asOfMatches(r: AsOfLocRow, q: string): boolean {
  const t = q.trim().toLowerCase()
  return !t || r.sku.toLowerCase().includes(t) || r.title.toLowerCase().includes(t)
}

/** The file of a past day, for the accountant: every row of the page, own warehouses first. `day` as YYYY-MM-DD: it stands in the head. */
export const asOfFile = (day: string): Array<{ header: string; value: (r: AsOfLocRow) => string | number }> => [
  { header: 'SKU', value: (r) => r.sku }, { header: 'Product', value: (r) => r.title }, { header: 'Place', value: (r) => r.code }, { header: 'Kind', value: (r) => (r.fba ? 'Amazon' : 'Own warehouse') },
  { header: `On hand at the end of ${day}`, value: (r) => r.then }, { header: 'On hand today', value: (r) => r.now ?? '' },
  ...pastValueFile<AsOfLocRow>(day, (r) => r.then, (r) => r.cost).map((c) => ({ ...c, value: (r: AsOfLocRow) => (r.fba ? '' : c.value(r)) })),
  { header: 'The movements add up', value: (r) => (r.exact ? 'yes' : 'no') },
]

/** The gap check's lines: "GALE-JKT-BLK-L at IT-RICCIONE: the ledger adds up to 3, the shelf says 4." */
export function gapLines(gaps: readonly AsOfGap[]): string[] {
  const out: string[] = []
  for (const g of gaps) {
    for (const l of g.levels ?? []) out.push(`${g.sku ?? 'A product'} at ${l.code}: the movements add up to ${n(l.ledgerSum)}, the shelf says ${n(l.quantity)}.`)
    if (!g.levels?.length) out.push(`${g.sku ?? 'A product'}: the movements do not add up.`)
  }
  return out
}

// ── Cost layers (S10b) ──

export interface ApiLayer {
  id: string
  receivedAt: string
  unitCostCents: number
  unitsReceived: number
  unitsRemaining: number
  inboundShipmentId: string | null
  stockMovementId: string | null
  notes: string | null
  locationCode: string | null
}
export interface CostLayersAnswer {
  product: { id: string; sku: string; name: string; costingMethod: string | null; weightedAvgCostCents: number | null; costPriceCents: number | null }
  layers: ApiLayer[]
}

export interface LayerRow { id: string; receivedAt: string; from: string; unitsIn: number; left: number; unitCost: number; valueLeft: number; usedUp: boolean }

export function layerRows(layers: readonly ApiLayer[]): LayerRow[] {
  return [...layers]
    .sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : a.receivedAt > b.receivedAt ? -1 : 0))
    .map((l) => {
      const where = l.locationCode ? ` · ${l.locationCode}` : ''
      const from = l.notes?.trim() ? l.notes.trim() : l.inboundShipmentId ? `Inbound receipt${where}` : l.stockMovementId ? `Stock movement${where}` : `Receipt${where}`
      return {
        id: l.id, receivedAt: l.receivedAt, from, unitsIn: l.unitsReceived, left: l.unitsRemaining,
        unitCost: l.unitCostCents / 100, valueLeft: (l.unitCostCents * l.unitsRemaining) / 100, usedUp: l.unitsRemaining <= 0,
      }
    })
}

export function layerTotals(rows: readonly LayerRow[]): { left: number; value: number } {
  return { left: rows.reduce((t, r) => t + r.left, 0), value: money2(rows.reduce((t, r) => t + r.valueLeft, 0)) }
}

// ── Year-end (S10b) ──

export interface YearEndCheck { tooMany: number; tooManyCents: number; missing: number; missingCents: number; withoutCost: number }

export interface YearEndView {
  year: number
  asOf: string
  source: 'snapshot' | 'live'
  notes: string | null
  units: number
  /** null = the server did not say (a sum that is hidden or missing is never €0.00). */
  valueCents: number | null
  byLocation: Array<{ code: string; name: string; units: number; valueCents: number | null }>
  /** Transport, customs, insurance and broker of these pieces: not in the value. null = not kept with that year. */
  onTopCents: number | null
  /** The cost layers against the shelves: what the value holds too much, and what it misses. null = nobody compared them. */
  check: YearEndCheck | null
  /** The goods at Amazon that can be sold, and Amazon's other numbers: not in the value. null = not kept with that year. */
  amazon: { units: number; valueCents: number; unitsWithoutCost: number; others: Array<{ condition: string; units: number }> } | null
  /** Pieces of the value that count as €0.00 because nobody knows what they cost; null = not kept with that year. */
  noCostUnits: number | null
  /** Everything behind the files for the accountant was kept with this year; null = not (saved before 29 December 2026). `movedSince`: movements of our own stock between the end of the year and that moment. */
  files: { keptAt: string; movedSince: number | null } | null
  /** When this year was saved last, and the sum it kept; null = never (or the server did not say). */
  saved: { at: string; valueCents: number; by: string | null } | null
  methods: string[]
  vat: string
  currencies: string[]
}

const METHOD_WORDS: Record<string, string> = { WAC: 'Weighted average (WAC)', FIFO: 'First in, first out (FIFO)', LIFO: 'Last in, first out (LIFO)' }
export const methodWords = (m: string) => METHOD_WORDS[m] ?? m

type Bucket = { units?: number; valueEurCents?: number; valueCents?: number }
const centsOf = (b: Bucket): number | null => { const v = b.valueEurCents ?? b.valueCents; return typeof v === 'number' && Number.isFinite(v) ? v : null }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function yearEndCheck(raw: unknown): YearEndCheck | null {
  if (!isObj(raw) || !isObj(raw.tooMany) || !isObj(raw.missing)) return null
  const many = raw.tooMany as Bucket
  const missing = raw.missing as Bucket & { withoutCost?: Bucket }
  return {
    tooMany: many.units ?? 0, tooManyCents: many.valueEurCents ?? 0, missing: missing.units ?? 0, missingCents: missing.valueEurCents ?? 0,
    withoutCost: missing.withoutCost?.units ?? 0,
  }
}
function amazonGoods(raw: unknown): YearEndView['amazon'] {
  if (!isObj(raw) || typeof raw.units !== 'number') return null
  const others = Array.isArray(raw.otherConditions) ? (raw.otherConditions as Array<{ condition?: unknown; units?: unknown }>) : []
  return {
    units: raw.units, valueCents: Number(raw.valueEurCents ?? 0), unitsWithoutCost: isObj(raw.withoutCost) ? Number(raw.withoutCost.units ?? 0) : 0,
    others: others.map((o) => ({ condition: String(o.condition ?? ''), units: Number(o.units ?? 0) })).filter((o) => o.units > 0),
  }
}

/** "100 pieces too many (€5,000.00) and 7 pieces too few (€50.00)" — null when they agree or nobody compared them. */
export function checkWords(c: YearEndCheck | null): string | null {
  if (!c || (c.tooMany === 0 && c.missing === 0)) return null
  const pieces = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'piece' : 'pieces'}`
  return [
    c.tooMany > 0 ? `${pieces(c.tooMany)} too many (${centsWords(c.tooManyCents)})` : '',
    // Without any cost there is no sum: €0.00 would say that they are worth nothing.
    c.missing > 0 ? `${pieces(c.missing)} too few (${c.withoutCost >= c.missing ? 'nobody knows what they cost' : `${centsWords(c.missingCents)}${c.withoutCost > 0 ? `; for ${c.withoutCost.toLocaleString('en-GB')} nobody knows a cost` : ''}`})` : '',
  ].filter(Boolean).join(' and ')
}

const CONDITION_WORDS: Record<string, string> = { UNFULFILLABLE: 'damaged', INBOUND: 'on their way to Amazon', RESERVED: 'kept back by Amazon', RESEARCHING: 'being searched by Amazon' }
/** Amazon's other numbers in words. The same piece can stand under several countries, so they are never added to the units. */
export const amazonOthers = (others: ReadonlyArray<{ condition: string; units: number }>): string =>
  others.map((o) => `${o.units.toLocaleString('en-GB')} ${CONDITION_WORDS[o.condition] ?? o.condition.toLowerCase()}`).join(' · ')

/** Reads both shapes the server keeps (the live compute, and a saved snapshot's JSON as it was written). */
export function yearEnd(raw: unknown): YearEndView | null {
  if (!isObj(raw) || typeof raw.year !== 'number') return null
  const total = isObj(raw.total) ? (raw.total as Bucket) : {}
  const locs: YearEndView['byLocation'] = []
  if (Array.isArray(raw.byLocation)) {
    for (const l of raw.byLocation as Array<Record<string, unknown>>) {
      locs.push({ code: String(l.locationCode ?? '(unassigned)'), name: String(l.locationName ?? ''), units: Number(l.units ?? 0), valueCents: centsOf(l as Bucket) })
    }
  } else if (isObj(raw.byLocation)) {
    for (const [code, v] of Object.entries(raw.byLocation)) {
      const b = (isObj(v) ? v : {}) as Bucket
      locs.push({ code, name: '', units: Number(b.units ?? 0), valueCents: centsOf(b) })
    }
  }
  const methods: string[] = []
  if (isObj(raw.byMethod)) {
    if (typeof raw.byMethod.method === 'string') methods.push(raw.byMethod.method)
    else for (const [m, v] of Object.entries(raw.byMethod)) if (isObj(v) && Number((v as Bucket).units ?? 0) > 0) methods.push(m)
  }
  const currencies = Array.isArray(raw.byCurrency)
    ? (raw.byCurrency as Array<Record<string, unknown>>).map((c) => String(c.currency ?? '')).filter(Boolean)
    : isObj(raw.byCurrency) ? Object.keys(raw.byCurrency) : []
  let vat = '—'
  const v = raw.vatTreatment
  if (isObj(v)) {
    if (typeof v.excluded === 'boolean') vat = v.excluded ? 'Excluded (cost net of VAT)' : 'Included (cost with VAT)'
    else {
      const has = (k: string) => isObj(v[k]) && Number((v[k] as Bucket).units ?? 0) > 0
      const parts = [has('netCapitalised') && 'Excluded (cost net of VAT)', has('grossCapitalised') && 'Included (cost with VAT)', has('unknownVat') && 'Not recorded on the receipts'].filter(Boolean) as string[]
      vat = parts.length ? parts.join(' · ') : '—'
    }
  }
  return {
    year: raw.year, asOf: String(raw.asOf ?? ''), source: raw.source === 'snapshot' ? 'snapshot' : 'live',
    // What the machine writes there ("cron-fired") is no note for the accountant.
    notes: typeof raw.notes === 'string' && raw.notes.trim() && !/^(cron-fired|manual replay)/.test(raw.notes) ? raw.notes.trim() : null,
    units: Number(total.units ?? 0), valueCents: centsOf(total),
    byLocation: locs.sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0) || a.code.localeCompare(b.code)),
    onTopCents: typeof raw.onTopEurCents === 'number' ? raw.onTopEurCents : null,
    check: yearEndCheck(raw.layerCheck), amazon: amazonGoods(raw.amazonFba),
    noCostUnits: typeof raw.unitsWithoutCost === 'number' ? raw.unitsWithoutCost : isObj(raw.files) && typeof raw.files.withoutCost === 'number' ? raw.files.withoutCost : null,
    files: isObj(raw.files) && typeof raw.files.keptAt === 'string' ? { keptAt: raw.files.keptAt, movedSince: typeof raw.files.movedSince === 'number' ? raw.files.movedSince : null } : null,
    saved: isObj(raw.saved) && typeof raw.saved.at === 'string' ? { at: raw.saved.at, valueCents: Number(raw.saved.valueEurCents ?? 0), by: typeof raw.saved.by === 'string' ? raw.saved.by : null } : null,
    methods, vat, currencies,
  }
}

/**
 * What the Year-end section shows: a saved snapshot; this year's live numbers ("not saved yet"); or, for a past year the
 * server answered live (it falls back to today's layers), "No snapshot for <year>" — today's numbers are never shown
 * under a past year's name.
 */
export function yearEndState(v: YearEndView | null, year: number, currentYear: number): 'snapshot' | 'live' | 'missing' | null {
  if (!v) return null
  if (v.source === 'snapshot') return 'snapshot'
  return year < currentYear ? 'missing' : 'live'
}

/** When the sum was kept: "Live now · Nexus keeps it at midnight on 31 December" · "Live now · saved 31 Dec 2026 18:02 as €99,417.56" · "31 Dec 2026 (end of the year) · saved 2 Jan 2027 10:12". */
export function savedWords(v: YearEndView, state: 'snapshot' | 'live'): string {
  // The day and the hour of one clock, the one the year ends by.
  const at = v.saved ? `saved ${dayWords(todayIn(Date.parse(v.saved.at)), true)} ${clockWords(v.saved.at, { timeZone: 'Europe/Rome' })}` : null
  if (state === 'live') return v.saved ? `Live now · ${at} as ${centsWords(v.saved.valueCents)}` : 'Live now · Nexus keeps it at midnight on 31 December'
  // Saved before the end: it is not the end of the year.
  if (at && savedEarly(v)) return at.replace(/^s/, 'S')
  return `${dayWords(v.asOf, true)} (end of the year)${at ? ` · ${at}` : ''}`
}
/** Nexus saves a year itself in the first minute after its end. Until this hour of 1 January it is the stock of 31 December. */
const IN_TIME_UNTIL = '00:10'
/** Who saved it: a person, Nexus on the last night of the year, or nobody kept it (a year saved before 28 December 2026). */
export function savedByWords(v: Pick<YearEndView, 'saved'>): string {
  if (!v.saved) return '—'
  return v.saved.by === 'system' ? 'Nexus, by itself' : v.saved.by ?? 'Not kept for this year'
}

/**
 * A year saved after it was over holds the stock of the day it was saved, not of 31 December: the layers of a past day cannot be read.
 * The day in words, or null when it was saved in time.
 */
export function savedLate(v: YearEndView): string | null {
  if (v.source !== 'snapshot' || !v.saved) return null
  const day = todayIn(Date.parse(v.saved.at))
  if (Number(day.slice(0, 4)) <= v.year) return null
  return day === `${v.year + 1}-01-01` && clockWords(v.saved.at, { timeZone: 'Europe/Rome' }) < IN_TIME_UNTIL ? null : dayWords(day, true)
}

/** A closed year that a person saved before it was over, and that nobody saved at its end: the day in words, else null. */
export function savedEarly(v: YearEndView): string | null {
  if (v.source !== 'snapshot' || !v.saved) return null
  // A clock may ring a blink too early: a minute before midnight is midnight.
  return Number(todayIn(Date.parse(v.saved.at) + 60_000).slice(0, 4)) <= v.year ? dayWords(todayIn(Date.parse(v.saved.at)), true) : null
}

/** The one line under the head: whether a person has something to do. */
export function yearLine(v: YearEndView, state: 'snapshot' | 'live'): string {
  if (state === 'live') return `You have nothing to do on 31 December. Nexus keeps ${v.year} by itself at midnight, for each business: what each product costs, the pieces in each place, the goods at Amazon and on the way, and the value.`
  if (savedEarly(v)) return `Nobody kept ${v.year} when it ended.`
  return `${v.saved?.by === 'system' ? `Nexus kept ${v.year} by itself.` : `${v.year} is kept.`} Download the files and send them to the accountant.`
}

/** What a year that was not kept in time still says; null = it was kept in time. */
export function lateWords(v: YearEndView): { title: string; text: string; tone: 'info' | 'warning' } | null {
  const early = savedEarly(v), late = savedLate(v), last = `31 December ${v.year}`
  if (early) return { tone: 'warning', title: `Saved on ${early}, before the year was over`, text: `It holds the stock of that day, not of ${last}. You can save a new one: it holds the stock of today.` }
  if (!late) return null
  const moved = v.files?.movedSince
  if (moved === 0) return { tone: 'info', title: `Kept on ${late}, after the year was over`, text: `No piece moved in between: it is still the stock of ${last}.` }
  return { tone: 'warning', title: `Kept on ${late}, after the year was over`, text: moved
    ? `${moved.toLocaleString('en-GB')} ${moved === 1 ? 'movement' : 'movements'} came in between. In the files the pieces of each place are counted back to ${last}. The value is of the day it was kept.`
    : `It holds the stock of that day, not of ${last}.` }
}

/** The year the page opens with: in December the one that ends now, else the last one. `today`: YYYY-MM-DD. */
export const yearAtFirst = (today: string, currentYear: number): number => (today.slice(5, 7) === '12' ? currentYear : currentYear - 1)

/** The years the picker offers: this year and the five before, newest first. */
export function yearChoices(currentYear: number): number[] {
  return Array.from({ length: 6 }, (_, i) => currentYear - i)
}
