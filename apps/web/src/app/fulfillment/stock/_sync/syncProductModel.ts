/**
 * ISR v2 ST-14 — the product sync page (`/fulfillment/stock/sync-control/product/[masterId]`, board S17), as pure
 * functions. No React: the tests import it in Node.
 *
 *   /…/product/<masterId>?q=&channel=&market=&mode=&lane=&family=&drift=1&page=&pageSize=
 *     every filter is kept in the URL (shareable, survives a refresh); `family` (one) is the server's scope — "Scoped to
 *     one family": every action applies to that family's listings only; several families narrow here.
 *
 *   filterChildren   the grid's rows (Channel, Market, Mode, Lane, Family, Drift only, search SKU or item id)
 *   variantMatrix    "Variants × where they sell": one row per SKU, one column per channel + market (Amazon EU one
 *                    column: one quantity per SKU; FBA and shared eBay their own columns)
 *   whyTerms         "Why 7 on Amazon EU": routed available − buffer = shows
 */
import { toParams, type SearchInput } from '../../_area/window/windowParam'
import { MODE_HELP, MODE_LABEL, type ProductMaster, type SyncFamily } from '../sync-control/sync-control-shared'
import { CHANNEL_ORDER, channelWord, hasDrift, marketCode, modeWords, type Mode, type Row } from './syncModel'
import { SYNC_LANES, SYNC_PAGE_SIZES, type SyncLane } from './syncParams'

export const PRODUCT_PAGE_SIZE = 25

export interface ProductParams {
  q: string
  channels: string[]
  markets: string[]
  modes: string[]
  lanes: SyncLane[]
  families: string[]
  drift: boolean
  page: number
  pageSize: number
}

export const DEFAULT_PRODUCT_PARAMS: ProductParams = {
  q: '', channels: [], markets: [], modes: [], lanes: [], families: [], drift: false, page: 1, pageSize: PRODUCT_PAGE_SIZE,
}

const MODES = Object.keys(MODE_LABEL)
function list(value: string | null, upper = true): string[] {
  const out = (value ?? '').split(',').map((v) => (upper ? v.trim().toUpperCase() : v.trim())).filter(Boolean)
  return [...new Set(out)]
}
function positive(value: string | null, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function parseProductParams(search: SearchInput): ProductParams {
  const p = toParams(search)
  const size = positive(p.get('pageSize'), PRODUCT_PAGE_SIZE)
  return {
    q: (p.get('q') ?? '').trim(),
    channels: list(p.get('channel')),
    markets: list(p.get('market')).map(marketCode),
    modes: list(p.get('mode')).filter((m) => MODES.includes(m)),
    lanes: list(p.get('lane')).filter((l): l is SyncLane => (SYNC_LANES as readonly string[]).includes(l)),
    // A family key is `CHANNEL:MARKET[:itemId]`: kept as written.
    families: list(p.get('family'), false),
    drift: p.get('drift') === '1' || p.get('drift') === 'true',
    page: positive(p.get('page'), 1),
    pageSize: (SYNC_PAGE_SIZES as readonly number[]).includes(size) ? size : PRODUCT_PAGE_SIZE,
  }
}

export function serializeProductParams(s: ProductParams): string {
  const p = new URLSearchParams()
  if (s.q) p.set('q', s.q)
  if (s.channels.length) p.set('channel', s.channels.join(','))
  if (s.markets.length) p.set('market', s.markets.join(','))
  if (s.modes.length) p.set('mode', s.modes.join(','))
  if (s.lanes.length) p.set('lane', s.lanes.join(','))
  if (s.families.length) p.set('family', s.families.join(','))
  if (s.drift) p.set('drift', '1')
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== PRODUCT_PAGE_SIZE) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

export const productFiltersOn = (s: ProductParams): number =>
  s.channels.length + s.markets.length + s.modes.length + s.lanes.length + s.families.length + (s.q ? 1 : 0) + (s.drift ? 1 : 0)

/** The one family the server scopes to (`?family=` with one key), else null. */
export const scopedFamily = (s: Pick<ProductParams, 'families'>): string | null => (s.families.length === 1 ? s.families[0]! : null)

/** A row's family key, as the server names it (`familyKeyOf`). */
export const familyKeyOfRow = (r: Pick<Row, 'channel' | 'marketplace' | 'itemId'>): string =>
  (r.itemId ? `${r.channel}:${r.marketplace}:${r.itemId}` : `${r.channel}:${r.marketplace}`)

export function sortChildren(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => a.sku.localeCompare(b.sku) || a.channel.localeCompare(b.channel) || a.marketplace.localeCompare(b.marketplace))
}

/** The grid's rows: every filter AND, each OR within (several families narrow here; one is the server's). */
export function filterChildren(rows: readonly Row[], f: ProductParams): Row[] {
  const needle = f.q.trim().toLowerCase()
  return rows.filter((r) =>
    (!f.channels.length || f.channels.includes(r.channel)) &&
    (!f.markets.length || f.markets.includes(marketCode(r.marketplace))) &&
    (!f.modes.length || f.modes.includes(r.mode)) &&
    (!f.lanes.length || f.lanes.includes(r.lane)) &&
    (f.families.length <= 1 || f.families.includes(familyKeyOfRow(r))) &&
    (!f.drift || hasDrift(r)) &&
    (!needle || r.sku.toLowerCase().includes(needle) || (r.itemId ?? '').includes(needle)))
}

/** The export of this product, with the page's filters: the workbook matches the filtered view. */
export function productExportQuery(masterId: string, f: ProductParams): string {
  const p = new URLSearchParams({ masterId })
  if (f.families.length) p.set('family', f.families.join(','))
  if (f.channels.length) p.set('channel', f.channels.join(','))
  if (f.markets.length) p.set('market', f.markets.join(','))
  if (f.modes.length) p.set('mode', f.modes.join(','))
  if (f.lanes.length) p.set('lane', f.lanes.join(','))
  if (f.drift) p.set('drift', '1')
  if (f.q) p.set('q', f.q)
  return p.toString()
}

/** The filters' choices, from the product's own rows (only real options). */
export function productFacets(rows: readonly Row[]): { channels: string[]; markets: string[]; modes: Mode[] } {
  const ch = new Set<string>(); const mk = new Set<string>(); const md = new Set<Mode>()
  for (const r of rows) { ch.add(r.channel); mk.add(marketCode(r.marketplace)); md.add(r.mode) }
  return {
    channels: [...CHANNEL_ORDER.filter((c) => ch.has(c)), ...[...ch].filter((c) => !(CHANNEL_ORDER as readonly string[]).includes(c)).sort()],
    markets: [...mk].sort(),
    modes: (Object.keys(MODE_LABEL) as Mode[]).filter((m) => md.has(m)),
  }
}

// ── The header line ──

/** "8 variants · 31 listings · Amazon, eBay, Shopify, Etsy · 23 in stock (own)". */
export function productLine(m: Pick<ProductMaster, 'variantCount' | 'listingCount' | 'poolTotal' | 'rollup'>): string {
  const channels = CHANNEL_ORDER.filter((c) => m.rollup.channels.includes(c)).map(channelWord)
  return [
    `${m.variantCount} ${m.variantCount === 1 ? 'variant' : 'variants'}`,
    `${m.listingCount} ${m.listingCount === 1 ? 'listing' : 'listings'}`,
    channels.join(', '),
    `${m.poolTotal} in stock (own)`,
  ].filter(Boolean).join(' · ')
}

export const productModeWords = (m: Pick<ProductMaster, 'rollup'>): string => modeWords(m.rollup.modeCounts)

/** A family's "where": "eBay IT #2563 9174 4410", "Amazon EU", "Shopify". */
export function familyWhere(f: Pick<SyncFamily, 'channel' | 'marketplace' | 'itemId'>): string {
  const m = marketCode(f.marketplace)
  const where = m === 'GLOBAL' || m === 'DEFAULT' ? channelWord(f.channel) : `${channelWord(f.channel)} ${m}`
  return f.itemId ? `${where} #${f.itemId}` : where
}

// ── Variants × where they sell ──

const EU = ['BE', 'DE', 'ES', 'FR', 'IT', 'NL', 'PL', 'SE', 'IE']

export interface MatrixColumn { key: string; label: string; channel: string }
export interface MatrixCell { row: Row; intended: number | null; live: number | null; mode: Mode }
export interface MatrixRow { sku: string; name: string; imageUrl: string | null; productId: string | null; cells: Record<string, MatrixCell> }

/** The column a listing row is drawn in. */
export function matrixColumnOf(r: Pick<Row, 'channel' | 'marketplace' | 'mode' | 'lane'>): MatrixColumn {
  const m = marketCode(r.marketplace)
  const where = m === 'GLOBAL' || m === 'DEFAULT' ? channelWord(r.channel) : `${channelWord(r.channel)} ${m}`
  if (r.mode === 'FBA') return { key: `${r.channel}:${m}:FBA`, label: `${where} FBA`, channel: r.channel }
  if (r.lane === 'SHARED') return { key: `${r.channel}:${m}:SHARED`, label: `${where} shared`, channel: r.channel }
  if (r.channel === 'AMAZON' && EU.includes(m)) return { key: 'AMAZON:EU', label: 'Amazon EU', channel: r.channel }
  return { key: `${r.channel}:${m}`, label: where, channel: r.channel }
}

/** One row per SKU, one column per place it sells; a cell shows its first listing (EU markets share one number). */
export function variantMatrix(rows: readonly Row[]): { columns: MatrixColumn[]; rows: MatrixRow[] } {
  const columns = new Map<string, MatrixColumn>()
  const bySku = new Map<string, MatrixRow>()
  for (const r of sortChildren(rows)) {
    const col = matrixColumnOf(r)
    columns.set(col.key, col)
    const row = bySku.get(r.sku) ?? { sku: r.sku, name: r.variant || r.name || r.sku, imageUrl: r.imageUrl ?? null, productId: r.productId, cells: {} }
    if (!row.cells[col.key]) row.cells[col.key] = { row: r, intended: r.mode === 'FBA' ? null : r.intendedQty, live: r.liveQty, mode: r.mode }
    bySku.set(r.sku, row)
  }
  // Channel by channel; within one, the synced columns first, then FBA (the board: Amazon EU, Amazon DE FBA).
  const fba = (c: MatrixColumn) => (c.key.endsWith(':FBA') ? 1 : 0)
  const cols = [...columns.values()].sort((a, b) =>
    CHANNEL_ORDER.indexOf(a.channel as never) - CHANNEL_ORDER.indexOf(b.channel as never) || fba(a) - fba(b) || a.label.localeCompare(b.label))
  return { columns: cols, rows: [...bySku.values()] }
}

/** A cell's numbers: "7 → 7" (intended → live), the live number alone for FBA, "—" when unknown. */
export function cellNumbers(c: Pick<MatrixCell, 'intended' | 'live' | 'mode'>): string {
  if (c.mode === 'FBA') return c.live == null ? '—' : String(c.live)
  if (c.intended == null) return c.live == null ? '—' : String(c.live)
  return `${c.intended} → ${c.live ?? '—'}`
}

// ── Why this number ──

export interface WhyNumber {
  title: string
  terms: Array<{ label: string; value: number | string; op?: '−' }> | null
  result: { value: number; label: string } | null
  /** When there is no sum to draw (FBA, pinned, held, uncounted): the mode's own help, word for word. */
  sentence: string | null
  routedFrom: string
}

/** "Why 7 on Amazon EU · GALE-JKT-BLK-L": a Follow row is (available where it is routed) − buffer. */
export function whyNumber(r: Row): WhyNumber {
  const where = matrixColumnOf(r).label
  const shows = r.mode === 'FBA' ? r.liveQty : r.intendedQty
  const title = `Why ${shows ?? '—'} on ${where} · ${r.sku}`
  const routedFrom = r.mode === 'FBA' ? 'Amazon-managed' : r.routedLocations.length ? r.routedLocations.join(', ') : 'no warehouse routed'
  if (r.mode === 'FOLLOW' && r.intendedQty != null) {
    return {
      title, routedFrom, sentence: null,
      terms: [
        // Never below 0: at 0 with a buffer, the warehouses hold at most the buffer.
        { label: `Available (${routedFrom})`, value: r.intendedQty === 0 && r.buffer > 0 ? `≤ ${r.buffer}` : r.intendedQty + r.buffer },
        { label: 'Buffer', value: r.buffer, op: '−' },
      ],
      result: { value: r.intendedQty, label: `${where} shows` },
    }
  }
  return { title, routedFrom, terms: null, result: null, sentence: MODE_HELP[r.mode] ?? null }
}
