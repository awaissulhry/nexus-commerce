/**
 * FBA v3 FW-6 — the supply status on Stock › Overview (board X05), as pure functions. No React, no Next: the tests import
 * it in Node. Lane F owns it (ISR v2 ruling L9); the Stock page only mounts it (ruling L8, the one-line add-on).
 *
 *   supplyIdsUrl / supplyCountsUrl / familyUrl   the reads: the visible rows' statuses (batched ≤ 200 ids a read), the
 *                                                ladder counts, a family's sizes (to judge a family by its worst size)
 *   parseSupplyFilter / withSupplyFilter         the Status filter in the address: `supply=OUT,LOW` + `supplyWhere=OWN`
 *   supplyDimensionOptions / filterFromValues    the Status chip: the five ladder words + Where own / FBA / both
 *   rowSupplyView                                what a row's cell shows: loading, a status (a family: its worst size,
 *                                                "worst M" / "2 of 5 sizes out"), or the neutral word (Shared, Not judged)
 *   filterSupplyRows                             the rows of this page that match the filter (the Stock list read has
 *                                                no supply filter yet: said under the grid, never hidden)
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import {
  SUPPLY_LEVELS, supplySeverity, type SupplyLevel, type SupplyPage, type SupplyStatus, type SupplyWhich,
} from '@nexus/shared/supply-status'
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

/** The ladder bar's counts (every judged SKU; the Where filter applies, the level never does). */
export function supplyCountsUrl(where: SupplyWhich | null): string {
  return `${SUPPLY_PATH}?pageSize=1${where ? `&where=${where}` : ''}`
}

/** A family's sizes (their ids, to judge the family by its worst size). */
export function familyUrl(parentId: string): string {
  return `/api/stock/products?parentId=${encodeURIComponent(parentId)}&pageSize=200`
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

export interface FamilyMember { productId: string; sku: string; size: string }

export interface SupplyReadState {
  statuses: ReadonlyMap<string, SupplyStatus>
  /** A family's sizes once read; undefined while not read; null when the read failed. */
  members: Readonly<Record<string, readonly FamilyMember[] | null | undefined>>
  /** The statuses' first read is under way. */
  loading: boolean
  /** The statuses' read failed and nothing is shown. */
  failed: boolean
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

const coverKey = (s: SupplyStatus) => Math.min(s.coverDays.own ?? Infinity, s.coverDays.fba ?? Infinity)

/** The worst size of a family: worst level first, then the shortest cover, then the SKU. */
export function familyWorst(members: readonly FamilyMember[], statuses: ReadonlyMap<string, SupplyStatus>) {
  const judged = members.flatMap((m) => {
    const s = statuses.get(m.productId)
    return s ? [{ member: m, status: s }] : []
  })
  if (!judged.length) return null
  judged.sort((a, b) => supplySeverity(a.status.level) - supplySeverity(b.status.level)
    || coverKey(a.status) - coverKey(b.status) || a.member.sku.localeCompare(b.member.sku))
  const out = judged.filter((j) => j.status.level === 'OUT').length
  return { ...judged[0], out, judged: judged.length }
}

/** A size's short name under its family ("GALE-JKT-BLK-M" under "GALE-JKT-BLK" → "M"); else its own SKU. */
export function sizeName(childSku: string, parentSku: string | null | undefined): string {
  if (parentSku && childSku.toUpperCase().startsWith(`${parentSku.toUpperCase()}-`)) {
    const rest = childSku.slice(parentSku.length + 1).trim()
    if (rest) return rest
  }
  return childSku
}

/** What the row's Supply status cell shows. */
export function rowSupplyView(row: SupplyRow, read: SupplyReadState): StockSupplyView {
  if (row.kind === 'parent') {
    const members = read.members[row.productId]
    if (members === undefined || (read.loading && read.statuses.size === 0)) return { kind: 'loading' }
    if (members === null) return { kind: 'neutral', ...NEUTRAL.familyUnread }
    if (read.failed) return { kind: 'neutral', ...NEUTRAL.notRead }
    const worst = familyWorst(members, read.statuses)
    if (!worst) return { kind: 'neutral', ...NEUTRAL.noSizes }
    const sizes = Math.max(row.sizes, members.length)
    if (worst.out >= 2) {
      return { kind: 'status', status: worst.status, cover: `${worst.out} of ${sizes} sizes out`, nextWords: `${worst.member.size}: ${worst.status.next.words}` }
    }
    return { kind: 'status', status: worst.status, cover: `worst ${worst.member.size} · ${supplyCoverText(worst.status, SUPPLY_LABELS)}` }
  }
  const status = read.statuses.get(row.productId)
  if (status) return { kind: 'status', status }
  if (read.loading) return { kind: 'loading' }
  if (read.failed) return { kind: 'neutral', ...NEUTRAL.notRead }
  if (row.tags.includes('Shared pool')) {
    return { kind: 'neutral', word: 'Shared', cover: row.shared != null ? `${row.shared.toLocaleString('en-GB')} from the pool` : 'from the pool', note: 'not ours to reorder' }
  }
  return { kind: 'neutral', ...NEUTRAL.notJudged }
}

/** Every product id whose status the page needs: the rows' own products and every family's sizes. */
export function neededIds(rows: readonly SupplyRow[], members: SupplyReadState['members']): string[] {
  const ids = new Set<string>()
  for (const r of rows) {
    if (r.kind !== 'parent') ids.add(r.productId)
    else for (const m of members[r.productId] ?? []) ids.add(m.productId)
  }
  return [...ids].sort()
}

/** The families on the page whose sizes are not read yet. */
export function unreadFamilies(rows: readonly SupplyRow[], members: SupplyReadState['members']): string[] {
  return [...new Set(rows.filter((r) => r.kind === 'parent' && members[r.productId] == null).map((r) => r.productId))]
}

// ── The filter on the page ──────────────────────────────────────────────────────────────────────────────────────────

function rowStatuses(row: SupplyRow, read: SupplyReadState): SupplyStatus[] {
  if (row.kind !== 'parent') {
    const s = read.statuses.get(row.productId)
    return s ? [s] : []
  }
  return (read.members[row.productId] ?? []).flatMap((m) => {
    const s = read.statuses.get(m.productId)
    return s ? [s] : []
  })
}

const matches = (s: SupplyStatus, f: SupplyFilter) =>
  (!f.levels.length || f.levels.includes(s.level)) && (!f.where || s.where.which === f.where)

/**
 * The rows that match: a size or a product by its own status; a family when one of its sizes matches. A row with no
 * status matches no filter. No filter: every row, as given.
 */
export function filterSupplyRows<R extends SupplyRow>(rows: R[], f: SupplyFilter, read: SupplyReadState): R[] {
  if (!supplyFiltersOn(f)) return rows
  return rows.filter((r) => rowStatuses(r, read).some((s) => matches(s, f)))
}

/** Under the grid while the filter is on: the Stock list read cannot filter by supply status yet. */
export const PAGE_ONLY_NOTE = 'Supply status filters the rows of this page for now: the page count is every product.'

// ── The ladder bar and the desk chip ────────────────────────────────────────────────────────────────────────────────

/** "Supply desk N": the SKUs that are Out or Critical (the summary's "23 critical or out"). */
export const deskCount = (counts: Partial<Record<SupplyLevel, number>> | null): number | null =>
  counts ? (counts.OUT ?? 0) + (counts.CRITICAL ?? 0) : null

export const DESK_LATER = 'the Supply desk (Replenishment › Supply desk, board X19) is built next'

/** The ladder bar's summary words: "186 SKUs · own + Amazon · 14 out (8 %) · 23 critical or out". */
export function ladderSummary(counts: Partial<Record<SupplyLevel, number>>, where: SupplyWhich | null) {
  const total = SUPPLY_LEVELS.reduce((n, l) => n + (counts[l] ?? 0), 0)
  const out = counts.OUT ?? 0
  const atRisk = out + (counts.CRITICAL ?? 0)
  const pct = total > 0 ? Math.round((out / total) * 100) : 0
  const scope = where === 'OWN' ? 'own' : where === 'FBA' ? 'Amazon FBA' : where === 'BOTH' ? 'own and Amazon both' : 'own + Amazon'
  return {
    total, scope,
    out: out > 0 ? SUPPLY_LABELS.ladderOut(out, pct) : null,
    atRisk: atRisk > 0 ? SUPPLY_LABELS.ladderAtRisk(atRisk) : null,
  }
}

/** A `supply.status_changed` event (FB-5, on the inbound event stream). */
export const SUPPLY_EVENT = 'supply.status_changed'
