/**
 * ISR v2 ST-2 — the Overview's rows, words and numbers (boards S01, S01c, S01P, S14), as pure functions. No React, no
 * Next: the tests import it in Node.
 *
 *   productsQuery(state, parentId?)   GET /api/stock/products query from the address (table; a family's sizes too)
 *   byProductQuery(state)             GET /api/stock/by-product query (Matrix and Cards: the page and its size)
 *   productRows(product, opts)        one product → its grid rows: a family = one parent row; a product = one row per
 *                                     own warehouse it sits in (S01: "Grid product × location")
 *   overviewRows(answer, kids, open, state)   the grid's flat rows: parents, the sizes of the open ones under them, sorted
 *   statusOf / STATUS_WORDS / statusTone       the row's stock state, in words, with its one tone
 *   statusBar(kpis)                   the "Stock status" bar: parts, words, and the severe line at ≥ 25 % out
 *   tilesOf(kpis)                     the own-warehouse tiles and the kept-apart group (FBA · Shopify mirror · shared pool)
 *   matrixOf / cardsOf                Matrix and Cards from the by-product answer, honouring the location chip (§6.2 #8)
 *
 * Numbers contract (plan §2): on hand / reserved / available / value are own WAREHOUSE shelves only. Amazon FBA, the
 * Shopify mirror and a shared pool are shown apart and never added in. FBA is read only everywhere: nothing here builds
 * a write for it.
 */
import { whenWords } from '../../_lib/whenWords'
import type { OverviewParams, OverviewSort, StockStatus } from '../_lib/stockParams'

// ── The API's answers ───────────────────────────────────────────────────────────────────────────────────────────────

export interface ApiLocation { id: string; code: string; name: string; type: string }

export interface ApiLevel {
  id: string
  location: ApiLocation
  quantity: number
  reserved: number
  available: number
  reorderThreshold: number | null
  lastUpdatedAt: string | null
}

export interface ApiBucket { onHand: number; reserved: number; available: number }

/** The lender's pool a product sells from (shared stock): shown beside its own numbers, never added. */
export interface PoolSource { lenderName: string; available: number; products?: number }

export interface ApiProduct {
  id: string
  sku: string
  name: string
  amazonAsin: string | null
  isParent: boolean
  parentId: string | null
  abcClass: 'A' | 'B' | 'C' | 'D' | null
  fulfillmentMethod: 'FBA' | 'FBM' | 'BOTH' | null
  lowStockThreshold: number
  costPrice: number | null
  thumbnailUrl: string | null
  childCount: number
  totalStock: number
  totalReserved: number
  totalAvailable: number
  inTransit?: number
  fba?: ApiBucket
  mirror?: { onHand: number }
  fbaStock?: number
  poolSource?: PoolSource | null
  lastUpdatedAt: string | null
  stockLevels: ApiLevel[]
}

export interface ProductsAnswer { items: ApiProduct[]; total: number; page: number; pageSize: number; totalPages: number }

export interface StockKpis {
  totalStockUnits: number
  totalStockValue: number
  totalReserved: number
  totalAvailable: number
  fbaOnHand: number
  fbaAvailable: number
  shopifyMirror?: { units: number; locations: number; asOf: string | null }
  inTransitUnits?: number
  inTransitTransfers?: number
  stockouts: number
  critical: number
  low: number
  healthy: number
  totalSkus: number
  sharedSkus?: number
  activeLocations: number
}

export interface ByProductLevel { id: string; locationId: string; quantity: number; reserved: number; available: number; lastUpdatedAt: string | null }
export interface ByProductItem {
  id: string
  sku: string
  name: string
  lowStockThreshold: number
  thumbnailUrl: string | null
  poolSource?: PoolSource | null
  stockLevels: ByProductLevel[]
}
export interface ByProductAnswer { locations: ApiLocation[]; products: ByProductItem[]; total: number; page: number; pageSize: number; totalPages: number }

// ── Queries ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The list read. The API filters ONE status and ONE location: the Status chip is a single pick (the status bar part is
 * the same filter); with two locations ticked the read is unfiltered and the rows keep only those locations (on screen).
 * A family's sizes (`parentId`) follow the page's filters but not the search (a size rarely repeats the family words).
 */
export function productsQuery(state: OverviewParams, parentId?: string): string {
  const q = new URLSearchParams()
  if (parentId) {
    q.set('parentId', parentId)
    q.set('pageSize', '200')
  } else {
    q.set('page', String(state.page))
    q.set('pageSize', String(Math.min(200, state.pageSize)))
    if (state.q) q.set('search', state.q)
  }
  if (state.status[0]) q.set('status', state.status[0])
  if (state.location.length === 1) q.set('locationCode', state.location[0])
  if (state.abc.length) q.set('abcClass', state.abc.join(','))
  if (state.fulfilment.length) q.set('fulfillmentMethod', state.fulfilment.join(','))
  return q.toString()
}

/** Matrix and Cards: the page and its size (§6.2 #8: the old page stopped at 100), the status and the search. */
export function byProductQuery(state: OverviewParams): string {
  const q = new URLSearchParams()
  q.set('page', String(state.page))
  q.set('pageSize', String(Math.min(200, state.pageSize)))
  if (state.status[0]) q.set('status', state.status[0])
  if (state.q) q.set('search', state.q)
  return q.toString()
}

/** Matrix and Cards cannot filter ABC or fulfilment yet (the by-product read has no such filter): said, never hidden. */
export function matrixIgnores(state: OverviewParams): string | null {
  const off = [state.abc.length ? 'ABC' : '', state.fulfilment.length ? 'Fulfilment' : ''].filter(Boolean)
  return off.length ? `${off.join(' and ')} filter${off.length > 1 ? 's' : ''} apply in Table only for now.` : null
}

// ── Status ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The server's bands (stock-status.ts): 0 out, ≤ 5 critical, ≤ the product's own threshold low. */
export const CRITICAL_UNITS = 5

export type RowStatus = StockStatus | 'SOME_OUT'

export const STATUS_WORDS: Readonly<Record<RowStatus, string>> = {
  IN_STOCK: 'In stock', LOW: 'Low', CRITICAL: 'Critical', OUT_OF_STOCK: 'Out of stock', SOME_OUT: 'Some sizes out',
}

export type StatusToneName = 'success' | 'warning' | 'danger'

/** Addendum 1 colours: Critical / Out = bad (red), Low = warn (amber), OK = good; "Some sizes out" = warn with its words. */
export const STATUS_TONE: Readonly<Record<RowStatus, StatusToneName>> = {
  IN_STOCK: 'success', LOW: 'warning', CRITICAL: 'danger', OUT_OF_STOCK: 'danger', SOME_OUT: 'warning',
}

/** A count's state, as the server judges it (a product that sells from a pool counts the pool's free units too). */
export function statusOf(units: number, lowStockThreshold: number): StockStatus {
  if (units <= 0) return 'OUT_OF_STOCK'
  if (units <= CRITICAL_UNITS) return 'CRITICAL'
  if (units <= lowStockThreshold) return 'LOW'
  return 'IN_STOCK'
}

const WORST: readonly StockStatus[] = ['OUT_OF_STOCK', 'CRITICAL', 'LOW', 'IN_STOCK']

/** A family from its sizes: all out → Out; some out → "Some sizes out"; else the worst size. */
export function familyStatus(sizes: readonly StockStatus[]): RowStatus | null {
  if (!sizes.length) return null
  const out = sizes.filter((s) => s === 'OUT_OF_STOCK').length
  if (out === sizes.length) return 'OUT_OF_STOCK'
  if (out > 0) return 'SOME_OUT'
  return WORST.find((s) => sizes.includes(s)) ?? 'IN_STOCK'
}

// ── Rows ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type RowKind = 'parent' | 'child' | 'single'

export interface OverviewRow {
  /** `<productId>:<locationId>`; a family or a product with no own shelf: `<productId>:-`. */
  id: string
  kind: RowKind
  productId: string
  parentId: string | null
  sku: string
  title: string
  thumbnailUrl: string | null
  /** FBM / FBA / Shared pool, in that order. */
  tags: string[]
  /** A family: how many sizes. */
  sizes: number
  locationId: string | null
  locationCode: string | null
  /** A family: the own warehouses its sizes sit in. */
  locationCodes: string[]
  onHand: number
  reserved: number
  available: number
  /** A pool's free units, shown "+ 27 shared" under Available (first row of a product only). */
  shared: number | null
  /** Units on open transfers (first row of a product only, never added). */
  inTransit: number | null
  /** The reorder point (RULING O4: kept here, "moves later"); a family: none. */
  reorderAt: number | null
  /** The own-warehouse stock level this row is (bulk Set reorder point writes it); null for a family or no shelf. */
  levelId: string | null
  /** The level's own reorder point; null = it uses the product's number. */
  levelReorderAt: number | null
  /** Amazon's number, read only (first row of a product only). */
  fba: number | null
  /** Own on hand × unit cost; null when the cost is not known. */
  value: number | null
  abc: 'A' | 'B' | 'C' | 'D' | null
  /** The level's own last write (not the largest level's, §6.2 #16). */
  lastMove: string | null
  status: RowStatus
  /** The count can be set here: a size or product on an own warehouse shelf. */
  countable: boolean
  /** Why not, for the cell's title. */
  notCountable: string | null
}

export const FAMILY_NOT_COUNTABLE = 'Open the sizes to count: the family total is the sum of its sizes.'
export const NO_SHELF = 'Not on an own warehouse shelf yet: count it from the product window.'

/** FBM / FBA / Shared pool, as the product's fulfilment and pool say. */
export function tagsOf(p: Pick<ApiProduct, 'fulfillmentMethod' | 'poolSource'>): string[] {
  const out: string[] = []
  if (p.fulfillmentMethod === 'FBM' || p.fulfillmentMethod === 'BOTH') out.push('FBM')
  if (p.fulfillmentMethod === 'FBA' || p.fulfillmentMethod === 'BOTH') out.push('FBA')
  if (p.poolSource) out.push('Shared pool')
  return out
}

/** A size's name from its SKU under the family's ("GALE-JKT-BLK-S" under "GALE-JKT-BLK" → "Size S"); else its own name. */
export function sizeTitle(child: Pick<ApiProduct, 'sku' | 'name'>, parentSku: string | null | undefined): string {
  if (parentSku && child.sku.toUpperCase().startsWith(`${parentSku.toUpperCase()}-`)) {
    const rest = child.sku.slice(parentSku.length + 1).trim()
    if (rest) return `Size ${rest}`
  }
  return child.name
}

const ownLevels = (p: ApiProduct) => p.stockLevels.filter((l) => l.location.type === 'WAREHOUSE')
const money = (units: number, cost: number | null) => (cost == null ? null : Math.round(units * cost * 100) / 100)

export interface RowOptions {
  /** Location codes the page shows (the Location chip); empty = all. */
  locations: readonly string[]
  /** A size: its family's SKU (for its title). */
  parentSku?: string | null
  /** A family: its sizes' states once read (its status says "Some sizes out"). */
  sizeStates?: readonly StockStatus[]
}

export function productRows(p: ApiProduct, opts: RowOptions): OverviewRow[] {
  const kind: RowKind = p.isParent ? 'parent' : p.parentId ? 'child' : 'single'
  const tags = tagsOf(p)
  const fba = p.fba?.onHand ?? p.fbaStock ?? 0
  const pool = p.poolSource?.available ?? 0
  const base = {
    productId: p.id, parentId: p.parentId, sku: p.sku, thumbnailUrl: p.thumbnailUrl, tags, abc: p.abcClass,
    sizes: p.isParent ? p.childCount : 0,
  }
  if (p.isParent) {
    const codes = [...new Set(ownLevels(p).map((l) => l.location.code))]
    const shown = opts.locations.length ? codes.filter((c) => opts.locations.includes(c)) : codes
    const fromSizes = opts.sizeStates ? familyStatus(opts.sizeStates) : null
    return [{
      ...base, id: `${p.id}:-`, kind, title: p.name, locationId: null, locationCode: null, locationCodes: shown,
      onHand: p.totalStock, reserved: p.totalReserved, available: p.totalAvailable,
      shared: p.poolSource ? pool : null, inTransit: p.inTransit ?? 0, reorderAt: null, levelId: null, levelReorderAt: null, fba,
      value: money(p.totalStock, p.costPrice), lastMove: p.lastUpdatedAt,
      status: fromSizes ?? statusOf(p.totalStock + pool, p.lowStockThreshold),
      countable: false, notCountable: FAMILY_NOT_COUNTABLE,
    }]
  }
  const title = kind === 'child' ? sizeTitle(p, opts.parentSku) : p.name
  const levels = ownLevels(p).filter((l) => !opts.locations.length || opts.locations.includes(l.location.code))
  if (!levels.length) {
    if (opts.locations.length) return []
    return [{
      ...base, id: `${p.id}:-`, kind, title, locationId: null, locationCode: null, locationCodes: [],
      onHand: 0, reserved: 0, available: 0, shared: p.poolSource ? pool : null, inTransit: p.inTransit ?? 0,
      reorderAt: p.lowStockThreshold, levelId: null, levelReorderAt: null, fba, value: money(0, p.costPrice), lastMove: p.lastUpdatedAt,
      status: statusOf(pool, p.lowStockThreshold), countable: false, notCountable: NO_SHELF,
    }]
  }
  return levels.map((l, i) => {
    const first = i === 0
    return {
      ...base, id: `${p.id}:${l.location.id}`, kind, title, locationId: l.location.id, locationCode: l.location.code,
      locationCodes: [l.location.code],
      onHand: l.quantity, reserved: l.reserved, available: l.available,
      shared: first && p.poolSource ? pool : null,
      inTransit: first ? p.inTransit ?? 0 : null,
      reorderAt: l.reorderThreshold ?? p.lowStockThreshold,
      levelId: l.id,
      levelReorderAt: l.reorderThreshold,
      fba: first ? fba : null,
      value: money(l.quantity, p.costPrice),
      lastMove: l.lastUpdatedAt,
      status: statusOf(l.quantity + (first ? pool : 0), l.reorderThreshold ?? p.lowStockThreshold),
      countable: true, notCountable: null,
    }
  })
}

/** The leaf states of a family's sizes (one per size: its own total, pool counted). */
export function sizeStates(children: readonly ApiProduct[]): StockStatus[] {
  return children.filter((c) => !c.isParent).map((c) => statusOf(c.totalStock + (c.poolSource?.available ?? 0), c.lowStockThreshold))
}

type SortKey = Exclude<OverviewSort, 'product'>
const SORT_VALUE: Record<SortKey, (r: OverviewRow) => number> = {
  'on-hand': (r) => r.onHand,
  available: (r) => r.available,
  value: (r) => r.value ?? -1,
  'last-move': (r) => (r.lastMove ? Date.parse(r.lastMove) || 0 : 0),
}

/** The orders, as the Sort chip says them. `product` is the server's own order. */
export const SORT_WORDS: Readonly<Record<OverviewSort, { label: string; short: string }>> = {
  product: { label: 'Product A–Z (the server’s order)', short: 'Product A–Z' },
  'on-hand': { label: 'On hand, most first (this page)', short: 'On hand ↓' },
  available: { label: 'Available, fewest first (this page)', short: 'Available ↑' },
  value: { label: 'Value, highest first (this page)', short: 'Value ↓' },
  'last-move': { label: 'Last move, newest first (this page)', short: 'Last move ↓' },
}

/**
 * The grid's rows: every top-level product's rows, an open family's sizes right under it (their own rows, the page's
 * location chip honoured), sorted by the chip (families move as one; sizes keep the server order under them).
 */
export function overviewRows(
  items: readonly ApiProduct[],
  kids: Readonly<Record<string, readonly ApiProduct[] | undefined>>,
  open: ReadonlySet<string>,
  state: Pick<OverviewParams, 'location' | 'sort'>,
): OverviewRow[] {
  const groups = items.map((p) => {
    const children = p.isParent ? kids[p.id] : undefined
    const head = productRows(p, { locations: state.location, sizeStates: children ? sizeStates(children) : undefined })
    const under = p.isParent && open.has(p.id) && children
      ? children.flatMap((c) => productRows(c, { locations: state.location, parentSku: p.sku }))
      : []
    return { head, under }
  })
  if (state.sort !== 'product') {
    const val = SORT_VALUE[state.sort]
    const dir = state.sort === 'available' ? 1 : -1
    groups.sort((a, b) => dir * ((a.head[0] ? val(a.head[0]) : 0) - (b.head[0] ? val(b.head[0]) : 0)))
  }
  return groups.flatMap((g) => [...g.head, ...g.under])
}

/** The Last move cell (S01): "10:31" today, "Yesterday", else "9 Dec" (+ the year when not this year); none → "—". */
export function lastMoveWords(at: string | null, now: number): string {
  const w = whenWords(at, { now })
  if (w.startsWith('Today ')) return w.slice(6)
  if (w.startsWith('Yesterday ')) return 'Yesterday'
  return w.replace(/^[A-Z][a-z]{2} /, '').replace(/ \d{2}:\d{2}$/, '')
}

/** A row's on-hand words for a screen reader and the CSV. */
/** Every warehouse of the row, in full ("IT-MAIN, IT-RICCIONE"): the CSV and the cell's title. */
export function rowWhere(row: Pick<OverviewRow, 'locationCode' | 'locationCodes'>): string {
  return row.locationCode ?? (row.locationCodes.length ? row.locationCodes.join(', ') : '—')
}

/** The Location cell, never cut: one code, or the first and "+n" ("IT-MAIN +2"); the title names them all. */
export function rowWhereShort(row: Pick<OverviewRow, 'locationCode' | 'locationCodes'>): string {
  if (row.locationCode) return row.locationCode
  const [first, ...rest] = row.locationCodes
  if (!first) return '—'
  return rest.length ? `${first} +${rest.length}` : first
}

// ── Status bar, tiles, needs a look ─────────────────────────────────────────────────────────────────────────────────

export interface StatusPart { id: StockStatus; label: string; value: number; pct: number; tone: 'good' | 'warn' | 'bad' }

export interface StatusBarView {
  parts: StatusPart[]
  total: number
  out: number
  outPct: number
  /** ≥ 25 % of the SKUs are out: said in words (S14), not only in red. */
  severe: boolean
  summary: string
}

const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0)

export const SEVERE_SHARE = 0.25
export const SEVERE_WORDS = 'severe: a quarter or more is out'

export function statusBar(k: Pick<StockKpis, 'healthy' | 'low' | 'critical' | 'stockouts' | 'totalSkus'>): StatusBarView {
  const total = k.totalSkus
  const parts: StatusPart[] = [
    { id: 'IN_STOCK', label: 'In stock', value: k.healthy, pct: pct(k.healthy, total), tone: 'good' },
    { id: 'LOW', label: 'Low', value: k.low, pct: pct(k.low, total), tone: 'warn' },
    { id: 'CRITICAL', label: 'Critical', value: k.critical, pct: pct(k.critical, total), tone: 'bad' },
    { id: 'OUT_OF_STOCK', label: 'Out of stock', value: k.stockouts, pct: pct(k.stockouts, total), tone: 'bad' },
  ]
  const severe = total > 0 && k.stockouts / total >= SEVERE_SHARE
  const outPct = pct(k.stockouts, total)
  const summary = `${total.toLocaleString('en-GB')} SKUs on own shelves · ${k.stockouts.toLocaleString('en-GB')} out (${outPct} %)${severe ? ` · ${SEVERE_WORDS}` : ''}`
  return { parts, total, out: k.stockouts, outPct, severe, summary }
}

export interface Tile { id: string; label: string; value: string; hint: string; locked?: boolean }

const n = (v: number) => v.toLocaleString('en-GB')
const euros = (v: number) => `€${Math.round(v).toLocaleString('en-GB')}`
export const NOT_READ = '—'

/** The five own tiles, then the three kept apart (never added to own stock). No answer → "—" everywhere (S14). */
export function tilesOf(k: StockKpis | null, warehouses: readonly string[] = []): { own: Tile[]; apart: Tile[] } {
  const v = (x: number | undefined, f: (x: number) => string = n) => (k && x != null ? f(x) : NOT_READ)
  const whWords = warehouses.length ? `${warehouses.length} warehouse${warehouses.length === 1 ? '' : 's'} · ${warehouses.join(', ')}` : 'own warehouses'
  const transfers = k?.inTransitTransfers ?? 0
  return {
    own: [
      { id: 'onHand', label: 'On hand', value: v(k?.totalStockUnits), hint: whWords },
      { id: 'reserved', label: 'Reserved', value: v(k?.totalReserved), hint: 'kept for orders and reservations' },
      { id: 'available', label: 'Available', value: v(k?.totalAvailable), hint: 'what the channels may sell' },
      { id: 'inTransit', label: 'In transit', value: v(k?.inTransitUnits), hint: `${n(transfers)} transfer${transfers === 1 ? '' : 's'} between our warehouses` },
      { id: 'value', label: 'Value at cost', value: v(k?.totalStockValue, euros), hint: 'own stock only · WAC' },
    ],
    apart: [
      { id: 'fba', label: 'Amazon FBA', value: v(k?.fbaOnHand), hint: 'Amazon’s number · read only', locked: true },
      {
        id: 'mirror', label: 'Shopify mirror', value: v(k?.shopifyMirror?.units),
        hint: k?.shopifyMirror ? `${n(k.shopifyMirror.locations)} Shopify location${k.shopifyMirror.locations === 1 ? '' : 's'}` : 'Shopify locations', locked: true,
      },
      { id: 'pool', label: 'Shared pool', value: v(k?.sharedSkus), hint: 'SKUs sell from a lender’s pool', locked: true },
    ],
  }
}

export interface LookChip { id: string; label: string; count: number; tone: 'danger' | 'warning' | 'neutral'; href: string }

export interface LookInputs {
  recallsOpen?: number | null
  pushFailures?: number | null
  stockoutRisk?: number | null
  allocationGaps?: number | null
  fbaChanges24h?: number | null
  countsOpen?: number | null
}

/** "Needs a look" (S01): the old Insights panel plus recalls, push failures and counts; only what has something. */
export function lookChips(i: LookInputs, hrefs: Readonly<Record<keyof LookInputs, string>>): LookChip[] {
  const all: Array<[keyof LookInputs, string, LookChip['tone']]> = [
    ['recallsOpen', 'Recalled lot', 'danger'],
    ['pushFailures', 'Push failures', 'danger'],
    ['stockoutRisk', 'Stockout risk', 'warning'],
    ['allocationGaps', 'Allocation gaps', 'warning'],
    ['countsOpen', 'Counts open', 'neutral'],
    ['fbaChanges24h', 'FBA changes 24 h', 'neutral'],
  ]
  return all.flatMap(([id, label, tone]) => {
    const count = i[id]
    return typeof count === 'number' && count > 0 ? [{ id, label, count, tone, href: hrefs[id] }] : []
  })
}

// ── Matrix and Cards ────────────────────────────────────────────────────────────────────────────────────────────────

export interface MatrixCell { available: number; onHand: number; reserved: number; tone: 'bad' | 'warn' | null }
export interface MatrixRow {
  id: string
  sku: string
  title: string
  thumbnailUrl: string | null
  cells: Record<string, MatrixCell | null>
  fba: number
  ownAvailable: number
}
export interface MatrixView { locations: ApiLocation[]; rows: MatrixRow[] }

/** Red at 0 on hand, amber at or under the reorder point (the board's legend says so in words). */
export function cellTone(onHand: number, threshold: number): MatrixCell['tone'] {
  if (onHand <= 0) return 'bad'
  if (onHand <= threshold) return 'warn'
  return null
}

/** One column per own warehouse (only the Location chip's when set), Amazon FBA locked, own available summed. */
export function matrixOf(answer: ByProductAnswer, locations: readonly string[]): MatrixView {
  const own = answer.locations.filter((l) => l.type === 'WAREHOUSE')
  const shown = locations.length ? own.filter((l) => locations.includes(l.code)) : own
  const fbaIds = new Set(answer.locations.filter((l) => l.type === 'AMAZON_FBA').map((l) => l.id))
  const ownIds = new Set(own.map((l) => l.id))
  return {
    locations: shown,
    rows: answer.products.map((p) => {
      const cells: Record<string, MatrixCell | null> = {}
      for (const loc of shown) {
        const l = p.stockLevels.find((x) => x.locationId === loc.id)
        cells[loc.code] = l ? { available: l.available, onHand: l.quantity, reserved: l.reserved, tone: cellTone(l.quantity, p.lowStockThreshold) } : null
      }
      return {
        id: p.id, sku: p.sku, title: p.name, thumbnailUrl: p.thumbnailUrl, cells,
        fba: p.stockLevels.filter((l) => fbaIds.has(l.locationId)).reduce((a, l) => a + l.quantity, 0),
        ownAvailable: p.stockLevels.filter((l) => ownIds.has(l.locationId)).reduce((a, l) => a + l.available, 0),
      }
    }),
  }
}

/** A matrix cell in words: "3 · of 4 · 1 res." (the matrix number is labelled, §6.2 #16). */
export function matrixCellWords(c: MatrixCell | null): { main: string; sub: string } {
  if (!c) return { main: '—', sub: 'not stocked here' }
  return { main: n(c.available), sub: `of ${n(c.onHand)}${c.reserved ? ` · ${n(c.reserved)} res.` : ''}` }
}

export interface CardChip { label: string; tone: 'bad' | 'warn' | 'neutral'; locked?: boolean }

/** Cards: one chip per shown own warehouse ("IT-MAIN 6 of 9"), FBA apart with a lock. */
export function cardChips(row: MatrixRow): CardChip[] {
  const chips: CardChip[] = Object.entries(row.cells).flatMap(([code, c]) => (c
    ? [{ label: `${code} ${n(c.available)} of ${n(c.onHand)}`, tone: c.tone === 'bad' ? 'bad' as const : c.tone === 'warn' ? 'warn' as const : 'neutral' as const }]
    : []))
  if (row.fba > 0) chips.push({ label: `FBA ${n(row.fba)}`, tone: 'neutral', locked: true })
  return chips
}

// ── Export ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CsvCol { header: string; value: (r: OverviewRow) => string | number | null }

/** The CSV the toolbar exports: the rows on screen, own numbers labelled as own (§6.2 #16). */
export const CSV_COLUMNS: readonly CsvCol[] = [
  { header: 'SKU', value: (r) => r.sku },
  { header: 'Product', value: (r) => r.title },
  { header: 'Row', value: (r) => r.kind },
  { header: 'Location', value: (r) => rowWhere(r) },
  { header: 'Status', value: (r) => STATUS_WORDS[r.status] },
  { header: 'On hand (own)', value: (r) => r.onHand },
  { header: 'Reserved (own)', value: (r) => r.reserved },
  { header: 'Available (own)', value: (r) => r.available },
  { header: 'Shared pool available', value: (r) => r.shared },
  { header: 'In transit', value: (r) => r.inTransit },
  { header: 'Reorder at', value: (r) => r.reorderAt },
  { header: 'Amazon FBA (read only)', value: (r) => r.fba },
  { header: 'Value at cost EUR (own)', value: (r) => r.value },
  { header: 'ABC', value: (r) => r.abc },
  { header: 'Last move', value: (r) => r.lastMove },
]
