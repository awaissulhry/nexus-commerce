/**
 * ISR v2 ST-10 — Stock › Amazon FBA (boards S09, S09P, S09s), as pure functions. No React: the tests import it in Node.
 *
 * READ ONLY. Nothing here, or on the page, sends a quantity anywhere: Amazon manages these numbers, and only the 15-min
 * FBA read (the API's amazon-inventory sweep) writes the FBA mirror. The page reads:
 *
 *   GET /api/stock/locations                     the AMAZON_FBA locations (one per market, or one EU pool) with their
 *                                                available / reserved totals, and the own WAREHOUSE totals ("Ours")
 *   GET /api/stock/by-product?locationId=<fba>   per FBA location, every product with a level there, with ALL its levels
 *                                                (so the own warehouse number of the same product comes along, apart)
 *   GET /api/fulfillment/fba/shipments           "On the way to Amazon": shipped / in transit / receiving, sent − received
 *   GET /api/stock/fba-pan-eu                    per fulfilment centre, aged, unfulfillable (the Pan-EU reader: a stub
 *                                                today, so these stay "Not connected yet" — never sample numbers)
 *   GET /api/stock/sync-status                   the 15-min FBA read: configured, switched on, the last change it read
 *
 *   parseFbaParams / serializeFbaParams   ?view=sku|centres|aged|unfulfillable|recon ?q= ?market= ?onTheWay=1 ?none=1 ?page=
 *                                         ?pageSize= (defaults left out; the product window's keys kept)
 */
import { marketplaceCode } from '@/lib/marketplace-code'

export const FBA_VIEWS = ['sku', 'centres', 'aged', 'unfulfillable', 'recon'] as const
export type FbaView = (typeof FBA_VIEWS)[number]
export const VIEW_WORDS: Record<FbaView, string> = {
  sku: 'By SKU', centres: 'Per centre', aged: 'Aged', unfulfillable: 'Unfulfillable', recon: 'FBA vs Nexus',
}

export const FBA_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_FBA_PAGE_SIZE = 50

export interface FbaParams {
  view: FbaView
  q: string
  market: string[]
  /** Brands picked (NO_BRAND = products with none); [] = every brand. */
  brand: string[]
  onTheWay: boolean
  /** Only what Amazon has none left of: in the picked markets, else in all of them together. */
  none: boolean
  page: number
  pageSize: number
}

export const DEFAULT_FBA_PARAMS: FbaParams = { view: 'sku', q: '', market: [], brand: [], onTheWay: false, none: false, page: 1, pageSize: DEFAULT_FBA_PAGE_SIZE }

type SearchInput = string | URLSearchParams
const toParams = (s: SearchInput) => (typeof s === 'string' ? new URLSearchParams(s.replace(/^\?/, '')) : new URLSearchParams(s))
const list = (raw: string | null) => (raw ?? '').split(',').map((v) => v.trim()).filter(Boolean)
function positive(raw: string | null, fallback: number): number {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function parseFbaParams(search: SearchInput): FbaParams {
  const p = toParams(search)
  const view = (p.get('view') ?? '').trim().toLowerCase()
  const pageSize = positive(p.get('pageSize'), DEFAULT_FBA_PAGE_SIZE)
  return {
    view: (FBA_VIEWS as readonly string[]).includes(view) ? (view as FbaView) : 'sku',
    q: (p.get('q') ?? '').trim(),
    market: [...new Set(list(p.get('market')).map((m) => m.toUpperCase()))],
    brand: [...new Set(list(p.get('brand')))],
    onTheWay: p.get('onTheWay') === '1',
    none: p.get('none') === '1',
    page: positive(p.get('page'), 1),
    pageSize: (FBA_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_FBA_PAGE_SIZE,
  }
}

const OWN_KEYS = ['view', 'q', 'market', 'brand', 'onTheWay', 'none', 'page', 'pageSize'] as const

export function serializeFbaParams(s: FbaParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  if (s.view !== 'sku') p.set('view', s.view)
  if (s.q) p.set('q', s.q)
  if (s.market.length) p.set('market', s.market.join(','))
  if (s.brand.length) p.set('brand', s.brand.join(','))
  if (s.onTheWay) p.set('onTheWay', '1')
  if (s.none) p.set('none', '1')
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== DEFAULT_FBA_PAGE_SIZE) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

export function fbaFiltersOn(s: FbaParams): number {
  return [s.q, s.market.length, s.brand.length, s.onTheWay, s.none].filter(Boolean).length
}

export function clearedFba(s: FbaParams): FbaParams {
  return { ...s, q: '', market: [], brand: [], onTheWay: false, none: false, page: 1 }
}

/* ── The reads ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface ApiLocation {
  id: string
  code: string
  name: string
  type: string
  isActive?: boolean
  servesMarketplaces?: string[] | null
  totalQuantity: number
  totalReserved: number
  totalAvailable: number
}
export interface LocationsAnswer { locations: ApiLocation[] }

export interface ApiLevel { id: string; locationId: string; quantity: number; reserved: number; available: number; lastUpdatedAt: string | null }
export interface ApiProduct {
  id: string
  sku: string
  name: string
  amazonAsin: string | null
  thumbnailUrl: string | null
  /** SK-4a: the brand (own, else the parent's) and the variant words ("Black · L"); absent from an older API. */
  brand?: string | null
  variantWords?: string | null
  stockLevels: ApiLevel[]
}
export interface ByProductAnswer {
  locations: Array<{ id: string; code: string; name: string; type: string }>
  products: ApiProduct[]
  total: number
  page: number
  totalPages: number
}

export interface ApiShipment {
  id: string
  shipmentId: string
  status: string
  destinationFC: string
  items: Array<{ productId: string; quantitySent: number; quantityReceived: number }>
}
export interface ShipmentsAnswer { items: ApiShipment[] }

export interface PerFcRow {
  marketplaceId: string
  fulfillmentCenterId: string
  skuCount: number
  sellable: number
  unfulfillable: number
  inbound: number
  reserved: number
  researching: number
}
export interface PanEuRow {
  id: string
  productId: string | null
  sku: string
  marketplaceId: string
  fulfillmentCenterId: string
  quantity: number
  ageDays?: number | null
  productName: string | null
  thumbnailUrl: string | null
  abcClass: 'A' | 'B' | 'C' | 'D' | null
}
export interface PanEuAnswer { perFc: PerFcRow[]; aged: PanEuRow[]; unfulfillable: PanEuRow[]; generatedAt: string }

export interface FbaSyncStatus {
  amazonFbaCron: { configured: boolean; enabled: boolean; lastReconciliationAt: string | null; lastReconciliationDelta: number | null }
  panEu?: { enabledIntent: boolean; adapterWired: boolean; silentSkipRisk: boolean }
}

/* ── Markets (one column per AMAZON_FBA location) ────────────────────────────────────────────────────────────────── */

/** A marketplace id or code → its 2-letter code ("APJ6JRA9NG5V4" → "IT", "IT" → "IT"). */
export function marketCode(mp: string): string {
  return marketplaceCode(mp.trim())
}

export interface FbaMarket {
  /** The location id the market's numbers sit at. */
  id: string
  /** "IT", "DE" … or "EU" for the one Pan-EU pool location. */
  code: string
  /** "Amazon IT". */
  label: string
  available: number
  reserved: number
}

/** The market of an AMAZON_FBA location: the one market it serves, else the code's middle ("AMAZON-EU-FBA" → EU). */
export function marketOf(loc: Pick<ApiLocation, 'code' | 'name' | 'servesMarketplaces'>): { code: string; label: string } {
  const serves = (loc.servesMarketplaces ?? []).filter(Boolean)
  const fromCode = /^AMAZON-([A-Z]{2,6})-FBA$/i.exec(loc.code)?.[1]?.toUpperCase()
  const code = serves.length === 1 ? marketCode(serves[0]) : fromCode ?? loc.code
  return { code, label: serves.length === 1 || fromCode ? `Amazon ${code}` : loc.name || loc.code }
}

/** The active AMAZON_FBA locations as markets, in code order. */
export function fbaMarkets(locations: readonly ApiLocation[]): FbaMarket[] {
  return locations
    .filter((l) => l.type === 'AMAZON_FBA' && l.isActive !== false)
    .map((l) => ({ id: l.id, ...marketOf(l), available: l.totalAvailable, reserved: l.totalReserved }))
    .sort((a, b) => a.code.localeCompare(b.code))
}

/** The own warehouses ("Ours"): active WAREHOUSE locations. Shown apart, never added to Amazon's numbers. */
export function ownWarehouses(locations: readonly ApiLocation[]): ApiLocation[] {
  return locations.filter((l) => l.type === 'WAREHOUSE' && l.isActive !== false).sort((a, b) => a.code.localeCompare(b.code))
}

/* ── On the way to Amazon ────────────────────────────────────────────────────────────────────────────────────────── */

/** Shipments whose units left us and are not all counted in by Amazon. Drafts (WORKING) and closed ones are not. */
export const ON_THE_WAY_STATUSES = ['SHIPPED', 'IN_TRANSIT', 'RECEIVING'] as const

/** Units on the way per product: sent − received on every shipped / in-transit / receiving shipment (never below 0). */
export function onTheWayByProduct(shipments: readonly ApiShipment[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of shipments) {
    if (!(ON_THE_WAY_STATUSES as readonly string[]).includes(s.status)) continue
    for (const it of s.items ?? []) {
      const n = Math.max(0, (it.quantitySent ?? 0) - (it.quantityReceived ?? 0))
      if (n > 0) out.set(it.productId, (out.get(it.productId) ?? 0) + n)
    }
  }
  return out
}

/* ── The By SKU rows ─────────────────────────────────────────────────────────────────────────────────────────────── */

export interface FbaCell { available: number; reserved: number }

export interface FbaRow {
  id: string
  sku: string
  title: string
  asin: string | null
  thumbnailUrl: string | null
  /** The brand; null = none. */
  brand: string | null
  /** "Black · L" after the SKU; null = none. */
  variantWords: string | null
  /** Per market code: Amazon's available + reserved at that market's FBA location; absent = no level there. */
  cells: Record<string, FbaCell>
  /** Sum of available over every FBA market. */
  allFba: number
  /** Units on the way to Amazon (any market). */
  onTheWay: number
  /** Own WAREHOUSE available, apart: never added to Amazon's numbers. */
  ours: number
  /** The newest change Amazon's read made to one of its FBA levels (ISO), null when none. */
  lastChangedAt: string | null
}

/**
 * One row per product with a level at an FBA location. `products` may hold the same product more than once (one read
 * per FBA location); it is merged. `ownIds`: the own WAREHOUSE location ids.
 */
export function fbaRows(
  products: readonly ApiProduct[],
  markets: readonly FbaMarket[],
  ownIds: ReadonlySet<string>,
  onTheWay: ReadonlyMap<string, number>,
): FbaRow[] {
  const marketByLoc = new Map(markets.map((m) => [m.id, m.code]))
  const seen = new Map<string, FbaRow>()
  for (const p of products) {
    if (seen.has(p.id)) continue
    const cells: Record<string, FbaCell> = {}
    let allFba = 0
    let ours = 0
    let last: string | null = null
    let atAmazon = false
    for (const l of p.stockLevels ?? []) {
      const code = marketByLoc.get(l.locationId)
      if (code) {
        atAmazon = true
        const c = cells[code] ?? { available: 0, reserved: 0 }
        c.available += l.available
        c.reserved += l.reserved
        cells[code] = c
        allFba += l.available
        if (l.lastUpdatedAt && (!last || l.lastUpdatedAt > last)) last = l.lastUpdatedAt
      } else if (ownIds.has(l.locationId)) {
        ours += l.available
      }
    }
    if (!atAmazon) continue
    seen.set(p.id, {
      id: p.id, sku: p.sku, title: p.name, asin: p.amazonAsin, thumbnailUrl: p.thumbnailUrl,
      brand: p.brand?.trim() || null, variantWords: p.variantWords?.trim() || null,
      cells, allFba, onTheWay: onTheWay.get(p.id) ?? 0, ours, lastChangedAt: last,
    })
  }
  return [...seen.values()].sort((a, b) => a.sku.localeCompare(b.sku))
}

/** The Brand chip's value for a product with no brand. */
export const NO_BRAND = '(none)'
const brandKey = (r: Pick<FbaRow, 'brand'>) => r.brand ?? NO_BRAND

/** The Brand chip's options: every brand of the rows, A → Z, "No brand" last. */
export function fbaBrandOptions(rows: readonly FbaRow[]): Array<{ value: string; label: string }> {
  return [...new Set(rows.map(brandKey))]
    .sort((a, b) => Number(a === NO_BRAND) - Number(b === NO_BRAND) || a.localeCompare(b))
    .map((k) => ({ value: k, label: k === NO_BRAND ? 'No brand' : k }))
}

/** The rows the search and chips keep. Market: a level at one of the markets. Brand: one of the picked. On the way: something on the way. */
export function filterFbaRows(rows: readonly FbaRow[], s: Pick<FbaParams, 'q' | 'market' | 'onTheWay'> & { brand?: readonly string[]; none?: boolean }): FbaRow[] {
  const q = s.q.toLowerCase()
  return rows.filter((r) => {
    if (q && !r.sku.toLowerCase().includes(q) && !(r.asin ?? '').toLowerCase().includes(q) && !r.title.toLowerCase().includes(q)) return false
    if (s.market.length && !s.market.some((m) => r.cells[m])) return false
    if (s.brand?.length && !s.brand.includes(brandKey(r))) return false
    if (s.onTheWay && r.onTheWay <= 0) return false
    if (s.none && (s.market.length ? s.market.reduce((sum, code) => sum + (r.cells[code]?.available ?? 0), 0) : r.allFba) > 0) return false
    return true
  })
}

/** The newest FBA change among the rows (ISO), null when none. */
export function lastChange(rows: readonly FbaRow[]): string | null {
  let last: string | null = null
  for (const r of rows) if (r.lastChangedAt && (!last || r.lastChangedAt > last)) last = r.lastChangedAt
  return last
}

/* ── Tiles ───────────────────────────────────────────────────────────────────────────────────────────────────────── */

export interface FbaTiles {
  available: number
  reserved: number
  onTheWay: number
  ours: number
  skus: number
  markets: number
  ownCodes: string[]
}

export function fbaTiles(markets: readonly FbaMarket[], own: readonly ApiLocation[], rows: readonly FbaRow[], onTheWay: ReadonlyMap<string, number>): FbaTiles {
  let way = 0
  for (const n of onTheWay.values()) way += n
  return {
    available: markets.reduce((t, m) => t + m.available, 0),
    reserved: markets.reduce((t, m) => t + m.reserved, 0),
    onTheWay: way,
    ours: own.reduce((t, l) => t + l.totalAvailable, 0),
    skus: rows.length,
    markets: markets.length,
    ownCodes: own.map((l) => l.code),
  }
}

export const n = (v: number) => v.toLocaleString('en-GB')
export const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`

/** "sellable · 12 SKUs in 4 markets". */
export function availableHint(t: FbaTiles): string {
  return `sellable · ${plural(t.skus, 'SKU')} in ${plural(t.markets, 'market')}`
}

/** "available · IT-MAIN + IT-RICCIONE · apart, never added". */
export function oursHint(t: FbaTiles): string {
  return t.ownCodes.length ? `available · ${t.ownCodes.join(' + ')} · apart, never added` : 'available · apart, never added'
}

/** The bar of one market, as a share of the biggest market (0–100). */
export function marketShare(m: FbaMarket, markets: readonly FbaMarket[]): number {
  const max = Math.max(0, ...markets.map((x) => x.available))
  return max > 0 ? Math.round((m.available / max) * 100) : 0
}

/** "223 available · 0 reserved". */
export function marketWords(m: FbaMarket): string {
  return `${n(m.available)} available · ${n(m.reserved)} reserved`
}

/** The phone card's line: "IT 120 · FR 4 · ours 15 apart" (+ "(+24 on the way)" after the total). */
export function phoneLine(r: FbaRow, markets: readonly FbaMarket[]): string {
  const parts = markets.filter((m) => r.cells[m.code]).map((m) => `${m.code} ${n(r.cells[m.code].available)}`)
  if (r.onTheWay > 0) parts.push(`+${n(r.onTheWay)} on the way`)
  parts.push(`ours ${n(r.ours)} apart`)
  return parts.join(' · ')
}

/* ── The read line ("Read from Amazon …") ───────────────────────────────────────────────────────────────────────── */

export type ReadState = 'unknown' | 'noAccount' | 'off' | 'on'

export function readState(s: FbaSyncStatus | null): ReadState {
  if (!s) return 'unknown'
  if (!s.amazonFbaCron.configured) return 'noAccount'
  if (!s.amazonFbaCron.enabled) return 'off'
  return 'on'
}

/** "12 min ago", "3 h ago", "2 d ago", "just now". */
export function agoWords(iso: string, now: number): string {
  const ms = Math.max(0, now - Date.parse(iso))
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

/**
 * The read line's lead. The server records when Amazon's read last CHANGED a number (not every read: a read with no
 * change writes nothing), so the line says that and never claims a read time it does not have.
 */
export function readLead(lastIso: string | null, now: number, clock: (iso: string) => string): string {
  return lastIso ? `Last change read from Amazon ${agoWords(lastIso, now)} (${clock(lastIso)})` : 'No change read from Amazon yet'
}

/**
 * The read line's words (S09, S09s). `hasLevels`: Nexus holds FBA numbers. With no seller account they are the last
 * numbers held and do not refresh — said so; "appear after the first read" only when there are none at all. The phone
 * gets one short line (the first card within 600 px); "Read again now" is the desktop's.
 */
export function readLineWords(read: ReadState, o: { hasLevels: boolean; phone: boolean; lead: string; lastAt: string | null }): { head: string; tail: string } {
  if (read === 'noAccount') {
    if (o.phone) return o.hasLevels ? { head: 'No Amazon account:', tail: ' last numbers held, not refreshing' } : { head: 'No Amazon seller account yet', tail: '' }
    return o.hasLevels
      ? { head: 'No Amazon seller account connected.', tail: ' These are the last numbers Nexus holds; they do not refresh until one is connected.' }
      : { head: 'No Amazon seller account yet.', tail: ' Connect one in Settings › Channels; FBA numbers appear after the first read.' }
  }
  if (read === 'off') {
    if (o.phone) return { head: 'The 15-min FBA read is off', tail: ' · numbers as last read' }
    return { head: 'The 15-min FBA read is off.', tail: ` Server switch NEXUS_ENABLE_AMAZON_INVENTORY_CRON is off: the numbers stay as last read${o.lastAt ? ` (${o.lastAt})` : ''}. Reads only, never sends a quantity.` }
  }
  if (read === 'on') return { head: o.lead, tail: o.phone ? ' · every 15 min · read only' : ' · every 15 min · reads only, never sends a quantity' }
  return { head: o.lead, tail: o.phone ? ' · read only' : ' · reads only, never sends a quantity' }
}

/** The newer of two ISO times (either may be null). */
export function newer(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return a > b ? a : b
}

/* ── Pan-EU (per centre, aged, unfulfillable) ───────────────────────────────────────────────────────────────────── */

/** The Pan-EU reader is wired (the server says so) or has filled rows; else its views stay "Not connected yet". */
export function panEuConnected(status: FbaSyncStatus | null, snap: PanEuAnswer | null): boolean {
  if (status?.panEu?.adapterWired) return true
  return !!snap && (snap.perFc.length > 0 || snap.aged.length > 0 || snap.unfulfillable.length > 0)
}

/** "Sellable 120 · reserved 0 · inbound 24 · unfulfillable 0 · researching 1". */
export function centreWords(c: PerFcRow): string {
  return `Sellable ${n(c.sellable)} · reserved ${n(c.reserved)} · inbound ${n(c.inbound)} · unfulfillable ${n(c.unfulfillable)} · researching ${n(c.researching)}`
}

/* ── CSV ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function fbaCsvColumns(markets: readonly FbaMarket[]): Array<{ header: string; value: (r: FbaRow) => string | number }> {
  return [
    { header: 'SKU', value: (r) => r.sku },
    { header: 'Product', value: (r) => r.title },
    { header: 'Variant', value: (r) => r.variantWords ?? '' },
    { header: 'Brand', value: (r) => r.brand ?? '' },
    { header: 'ASIN', value: (r) => r.asin ?? '' },
    ...markets.flatMap((m) => [
      { header: `${m.label} available`, value: (r: FbaRow) => (r.cells[m.code] ? r.cells[m.code].available : '') },
      { header: `${m.label} reserved`, value: (r: FbaRow) => (r.cells[m.code] ? r.cells[m.code].reserved : '') },
    ]),
    { header: 'All FBA available', value: (r) => r.allFba },
    { header: 'On the way to Amazon', value: (r) => r.onTheWay },
    { header: 'Ours (apart)', value: (r) => r.ours },
  ]
}
