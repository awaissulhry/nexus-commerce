/**
 * FBA v3 FW-6 — the supply status on Stock › Overview (board X05), as pure functions. No React, no Next: the tests import
 * it in Node. Lane F owns it (ISR v2 ruling L9); the Stock page only mounts it (ruling L8, the one-line add-on).
 *
 *   supplyIdsUrl / supplyCountsUrl / familiesUrl the reads: the visible rows' statuses (batched ≤ 200 ids a read), the
 *                                                ladder counts, the families judged by their worst size (≤ 200 a read)
 *   parseSupplyFilter / withSupplyFilter         the Status filter in the address: `supply=OUT,LOW` + `supplyWhere=OWN`
 *   supplyDimensionOptions / filterFromValues    the Status chip: the five ladder words + Where own / FBA / both
 *   rowSupplyView                                what a row's cell shows: loading, a status (a family: its worst size,
 *                                                "worst M" / "2 of 5 sizes out"), or the neutral word (Shared, Not judged)
 *   supplyMatchUrl / stockIdsParam / matchNote   the filter over every product (SK-4b): supply names the matching ids
 *                                                (`idsOnly=1`), the Stock list read keeps those rows (`ids=`, ≤ 200)
 *   supplyCsvWords                               a row's supply status in words (the Export CSV column)
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import {
  SUPPLY_LEVELS, type SupplyFamilySummary, type SupplyLevel, type SupplyPage, type SupplyStatus, type SupplyWhich,
} from '@nexus/shared/supply-status'
import { sharePercents } from '@/design-system/charts/stage-bar'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import { supplyCoverText } from '@/design-system/viz/supply/supplyModel'

// ── The API's answer (GET /api/fulfillment/supply, apps/api/src/services/supply/supply-status.service.ts) ──────────

export interface SupplyListAnswer {
  rows: SupplyStatus[]
  total: number
  page: number
  pageSize: number
  /** Rows per level after every filter but `level`. */
  counts: Record<SupplyLevel, number>
  countsByPage?: Record<SupplyPage, number>
  warnings?: Array<{ source: string; message: string }>
  generatedAt?: string
  /** Only with `parentIds`: one entry per parent asked for. */
  families?: SupplyFamily[]
}

/** One family of `parentIds` (FB-3b): its worst size and its judged sizes per level (`familyWorst` on the server). */
export interface SupplyFamily extends SupplyFamilySummary {
  parentId: string
}

/** The API's cap on `ids` and `pageSize`. */
export const SUPPLY_IDS_MAX = 200

export const SUPPLY_PATH = '/api/fulfillment/supply'

/** The ids, once each, sorted (a stable read key), in reads of at most `max`. */
export function idChunks(ids: Iterable<string>, max = SUPPLY_IDS_MAX): string[][] {
  const all = [...new Set([...ids].filter(Boolean))].sort()
  const out: string[][] = []
  for (let i = 0; i < all.length; i += max) out.push(all.slice(i, i + max))
  return out
}

/** One read of the statuses of these products (≤ 200). */
export function supplyIdsUrl(ids: readonly string[]): string {
  return `${SUPPLY_PATH}?ids=${ids.map(encodeURIComponent).join(',')}&pageSize=${Math.min(SUPPLY_IDS_MAX, Math.max(1, ids.length))}`
}

/** GET /api/fulfillment/supply?idsOnly=1 (FB-3b): the ids that match, sorted worst first; no row bodies. */
export interface SupplyIdsAnswer {
  ids: string[]
  total: number
  /** More than the API's 5,000 matched. */
  capped: boolean
}

/** The ids that match the filter, over every judged SKU (null: the filter is off, nothing to ask). */
export function supplyMatchUrl(f: SupplyFilter): string | null {
  if (!supplyFiltersOn(f)) return null
  const q = new URLSearchParams({ idsOnly: '1' })
  if (f.levels.length) q.set('level', SUPPLY_LEVELS.filter((l) => f.levels.includes(l)).join(','))
  if (f.where) q.set('where', f.where)
  return `${SUPPLY_PATH}?${q.toString()}`
}

/** The cap of the Stock list reads' `ids=` (GET /api/stock/products and /by-product, SK-4b). */
export const STOCK_IDS_MAX = 200

/** The `ids=` the Stock list read is given: the first STOCK_IDS_MAX matching ids (worst first). */
export const stockIdsParam = (answer: SupplyIdsAnswer): string => answer.ids.slice(0, STOCK_IDS_MAX).join(',')

/** Under the sheet when the match is cut: the Stock read takes the first 200 (worst first). */
export function matchNote(answer: SupplyIdsAnswer): string | null {
  const total = Math.max(answer.total, answer.ids.length)
  if (total <= STOCK_IDS_MAX) return null
  return `Supply status shows the first ${STOCK_IDS_MAX} of ${total.toLocaleString('en-GB')} matching SKUs, worst first: narrow the filter to see the rest.`
}

/** The ladder bar's counts (every judged SKU; the Where filter applies, the level never does). */
export function supplyCountsUrl(where: SupplyWhich | null): string {
  return `${SUPPLY_PATH}?pageSize=1${where ? `&where=${where}` : ''}`
}

/** One read of these families (≤ 200), each judged by its worst size; the rows are not needed (`pageSize=1`). */
export function familiesUrl(parentIds: readonly string[]): string {
  return `${SUPPLY_PATH}?parentIds=${parentIds.map(encodeURIComponent).join(',')}&pageSize=1`
}

// ── The filter, in the address ──────────────────────────────────────────────────────────────────────────────────────

export const SUPPLY_LEVEL_KEY = 'supply'
export const SUPPLY_WHERE_KEY = 'supplyWhere'
const WHICH: readonly SupplyWhich[] = ['OWN', 'FBA', 'BOTH']

export interface SupplyFilter {
  levels: SupplyLevel[]
  where: SupplyWhich | null
}

export const NO_SUPPLY_FILTER: SupplyFilter = { levels: [], where: null }

export function parseSupplyFilter(query: string): SupplyFilter {
  const p = new URLSearchParams(query)
  const named = (p.get(SUPPLY_LEVEL_KEY) ?? '').split(',').map((v) => v.trim().toUpperCase())
  const levels = SUPPLY_LEVELS.filter((l) => named.includes(l))
  const where = (p.get(SUPPLY_WHERE_KEY) ?? '').trim().toUpperCase()
  return { levels, where: (WHICH as readonly string[]).includes(where) ? (where as SupplyWhich) : null }
}

/**
 * The query with this filter (back to the first page). The old stock-status filter (`status=`) is the same chip on
 * this board, so setting the supply filter drops it.
 */
export function withSupplyFilter(query: string, f: SupplyFilter): string {
  const p = new URLSearchParams(query)
  p.delete(SUPPLY_LEVEL_KEY)
  p.delete(SUPPLY_WHERE_KEY)
  p.delete('status')
  p.delete('page')
  if (f.levels.length) p.set(SUPPLY_LEVEL_KEY, SUPPLY_LEVELS.filter((l) => f.levels.includes(l)).join(','))
  if (f.where) p.set(SUPPLY_WHERE_KEY, f.where)
  return p.toString()
}

/** The query with no supply filter (Clear). */
export const withoutSupplyFilter = (query: string): string => {
  const p = new URLSearchParams(query)
  p.delete(SUPPLY_LEVEL_KEY)
  p.delete(SUPPLY_WHERE_KEY)
  return p.toString()
}

/** The Status chip counts once, like every other filter. */
export const supplyFiltersOn = (f: SupplyFilter): number => (f.levels.length || f.where ? 1 : 0)

/** A ladder part pressed: on when off, off when on (several may be on, like the chip). */
export function toggleLevel(f: SupplyFilter, level: SupplyLevel | null): SupplyFilter {
  if (level == null) return { ...f, levels: [] }
  return { ...f, levels: f.levels.includes(level) ? f.levels.filter((l) => l !== level) : [...f.levels, level] }
}

// ── The Status chip ─────────────────────────────────────────────────────────────────────────────────────────────────

const WHERE_PREFIX = 'where:'
export const WHERE_WORDS: Readonly<Record<SupplyWhich, string>> = { OWN: 'Where: own', FBA: 'Where: Amazon FBA', BOTH: 'Where: both' }

export function supplyDimensionOptions(counts: Partial<Record<SupplyLevel, number>> | null) {
  return [
    ...SUPPLY_LEVELS.map((l) => ({ value: l, label: SUPPLY_LABELS.levels[l], ...(counts?.[l] != null ? { count: counts[l] } : {}) })),
    ...WHICH.map((w) => ({ value: `${WHERE_PREFIX}${w}`, label: WHERE_WORDS[w] })),
  ]
}

export function filterValues(f: SupplyFilter): string[] {
  return [...f.levels, ...(f.where ? [`${WHERE_PREFIX}${f.where}`] : [])]
}

/** The chip's ticks → the filter. Where is one pick: the newest tick wins. */
export function filterFromValues(values: readonly string[], prev: SupplyFilter): SupplyFilter {
  const levels = SUPPLY_LEVELS.filter((l) => values.includes(l))
  const wheres = values.filter((v) => v.startsWith(WHERE_PREFIX)).map((v) => v.slice(WHERE_PREFIX.length) as SupplyWhich)
    .filter((w) => WHICH.includes(w))
  const fresh = wheres.find((w) => w !== prev.where)
  return { levels, where: fresh ?? wheres[0] ?? null }
}

// ── A row's cell ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The parts of a Stock row this file reads (OverviewRow has them all). */
export interface SupplyRow {
  id: string
  kind: 'parent' | 'child' | 'single'
  productId: string
  sku: string
  sizes: number
  shared: number | null
  tags: readonly string[]
}

export interface SupplyReadState {
  statuses: ReadonlyMap<string, SupplyStatus>
  /** A family once read; undefined while not read; null when the read failed. */
  families: Readonly<Record<string, SupplyFamily | null | undefined>>
  /** The statuses' first read is under way. */
  loading: boolean
  /** The statuses' last read failed. */
  failed: boolean
  /** The ids a read has answered. One that is not in it is being read, or was not read: never "not judged". */
  answered?: ReadonlySet<string>
}

export type StockSupplyView =
  | { kind: 'loading' }
  | { kind: 'status'; status: SupplyStatus; cover?: string; nextWords?: string }
  | { kind: 'neutral'; word: string; cover: string; note: string }

export const NEUTRAL = {
  notRead: { word: 'Not read', cover: 'supply status', note: 'the read did not answer' },
  notJudged: { word: 'Not judged', cover: 'no supply status', note: 'no sales or supplier yet' },
  familyUnread: { word: 'Sizes', cover: 'not read', note: 'open the family to see each size' },
  noSizes: { word: 'Sizes', cover: 'no sizes judged', note: 'no sales or supplier yet' },
} as const

/** A size's short name under its family ("GALE-JKT-BLK-M" under "GALE-JKT-BLK" → "M"); else its own SKU. */
export function sizeName(childSku: string, parentSku: string | null | undefined): string {
  if (parentSku && childSku.toUpperCase().startsWith(`${parentSku.toUpperCase()}-`)) {
    const rest = childSku.slice(parentSku.length + 1).trim()
    if (rest) return rest
  }
  return childSku
}

/** What the row's Supply status cell shows. A family shows its worst size's full status (read by its id). */
export function rowSupplyView(row: SupplyRow, read: SupplyReadState): StockSupplyView {
  if (row.kind === 'parent') {
    const family = read.families[row.productId]
    if (family === undefined) return { kind: 'loading' }
    if (family === null) return { kind: 'neutral', ...NEUTRAL.familyUnread }
    if (!family.worst) return { kind: 'neutral', ...NEUTRAL.noSizes }
    const status = read.statuses.get(family.worst.productId)
    if (!status) return read.failed ? { kind: 'neutral', ...NEUTRAL.notRead } : { kind: 'loading' }
    const size = sizeName(family.worst.sku, row.sku)
    const out = family.counts.OUT ?? 0
    const sizes = Math.max(row.sizes, family.sizes)
    if (out >= 2) return { kind: 'status', status, cover: `${out} of ${sizes} sizes out`, nextWords: `${size}: ${status.next.words}` }
    return { kind: 'status', status, cover: `worst ${size} · ${supplyCoverText(status, SUPPLY_LABELS)}` }
  }
  const status = read.statuses.get(row.productId)
  if (status) return { kind: 'status', status }
  if (read.answered && !read.answered.has(row.productId)) return read.failed ? { kind: 'neutral', ...NEUTRAL.notRead } : { kind: 'loading' }
  if (!read.answered && read.loading) return { kind: 'loading' }
  if (!read.answered && read.failed) return { kind: 'neutral', ...NEUTRAL.notRead }
  if (row.tags.includes('Shared pool')) {
    return { kind: 'neutral', word: 'Shared', cover: row.shared != null ? `${row.shared.toLocaleString('en-GB')} from the pool` : 'from the pool', note: 'not ours to reorder' }
  }
  return { kind: 'neutral', ...NEUTRAL.notJudged }
}

/** The families on the page (their ids, once each, sorted). */
export function familyIds(rows: readonly SupplyRow[]): string[] {
  return [...new Set(rows.filter((r) => r.kind === 'parent').map((r) => r.productId))].sort()
}

/** Every product id whose full status the page needs: the rows' own products and each read family's worst size. */
export function neededIds(rows: readonly SupplyRow[], families: SupplyReadState['families']): string[] {
  const ids = new Set<string>()
  for (const r of rows) {
    if (r.kind !== 'parent') ids.add(r.productId)
    else {
      const worst = families[r.productId]?.worst
      if (worst) ids.add(worst.productId)
    }
  }
  return [...ids].sort()
}

// ── Export ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A row's supply status in words for a CSV cell: "Out · worst M", "Low", "Not judged"; '' while it is read. */
export function supplyCsvWords(view: StockSupplyView): string {
  if (view.kind === 'loading') return ''
  if (view.kind === 'neutral') return view.word
  const level = SUPPLY_LABELS.levels[view.status.level]
  return view.cover ? `${level} · ${view.cover}` : level
}

// ── The ladder bar and the desk chip ────────────────────────────────────────────────────────────────────────────────

/** "Supply desk N": the SKUs that are Out or Critical (the summary's "23 critical or out"). */
export const deskCount = (counts: Partial<Record<SupplyLevel, number>> | null): number | null =>
  counts ? (counts.OUT ?? 0) + (counts.CRITICAL ?? 0) : null


/** The ladder bar's summary words: "186 SKUs · own + Amazon · 14 out (8 %) · 23 critical or out". */
export function ladderSummary(counts: Partial<Record<SupplyLevel, number>>, where: SupplyWhich | null) {
  const total = SUPPLY_LEVELS.reduce((n, l) => n + (counts[l] ?? 0), 0)
  const out = counts.OUT ?? 0
  const atRisk = out + (counts.CRITICAL ?? 0)
  // The chips under this line use the same rule, so "Out" never says 31 % here and 32 % there.
  const pct = sharePercents(SUPPLY_LEVELS.map((l) => counts[l] ?? 0))[SUPPLY_LEVELS.indexOf('OUT')]
  const scope = where === 'OWN' ? 'own' : where === 'FBA' ? 'Amazon FBA' : where === 'BOTH' ? 'own and Amazon both' : 'own + Amazon'
  return {
    total, scope,
    out: out > 0 ? SUPPLY_LABELS.ladderOut(out, pct) : null,
    atRisk: atRisk > 0 ? SUPPLY_LABELS.ladderAtRisk(atRisk) : null,
  }
}

/** A `supply.status_changed` event (FB-5, on the inbound event stream). */
export const SUPPLY_EVENT = 'supply.status_changed'
