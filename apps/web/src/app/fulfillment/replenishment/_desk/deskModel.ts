/**
 * FBA v3 FW-3 — Replenishment › Supply desk (boards X19 desktop, X20 phone), as pure functions. No React, no Next: the
 * tests import it in Node.
 *
 *   deskAddress / deskQuery     the page's state in the address: level, where, acts, brand, q, sort, page, pageSize
 *   deskListUrl / whereCountUrl the reads: the paged list (GET /api/fulfillment/supply, at-risk levels only) and the three
 *                               Where counts (pageSize=1, one per lane; All = their sum: a SKU has exactly one `which`)
 *   atRiskSummary / whereChips  "44 SKUs · 23 out or critical · own 26 · Amazon 9 · both 9" and All · Own only · …
 *   pageCards                   the four cards by the page that acts (`countsByPage`, `outByPage`), each opens that page
 *   ownCoverWords / amazonCoverWords / actsInWords / deskCsv
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity. The API (supply.routes.ts) is lane F's; the words of
 * the supply parts are F's (`@/design-system/viz/supply`), this file only lays them out for the desk.
 */
import { SUPPLY_PAGES, isAtRisk, supplySeverity, type SupplyLevel, type SupplyListRow, type SupplyPage, type SupplyStatus, type SupplyWhich } from '@nexus/shared/supply-status'
import { SUPPLY_LABELS } from '@/design-system/viz/supply/SupplyLabels'
import { coverDaysText } from '@/design-system/viz/supply/supplyModel'
import { needPress } from '../../outbound/fba/send/fromNeed'
import type { FamilyRead, FamilyRow } from '../_lib/families'
import { SUPPLY_PATH, sizeName, withSupplyFilter, type SupplyListAnswer } from '../../_area/supply/stockSupplyModel'

/** The levels the desk lists (Out, Critical, Low: something must happen). */
export const AT_RISK_LEVELS = ['OUT', 'CRITICAL', 'LOW'] as const satisfies readonly SupplyLevel[]
export type AtRiskLevel = (typeof AT_RISK_LEVELS)[number]

export const WHERE_LANES = ['OWN', 'FBA', 'BOTH'] as const satisfies readonly SupplyWhich[]

/** The API's sorts (supply-status.service.ts SUPPLY_SORTS). `level` = level, then the shortest cover. */
export const DESK_SORTS = ['level', 'cover', 'sku'] as const
export type DeskSort = (typeof DESK_SORTS)[number]
export const SORT_CHOICES: ReadonlyArray<{ value: DeskSort; label: string; short: string }> = [
  { value: 'level', label: 'Level, then cover', short: 'Level' },
  { value: 'cover', label: 'Cover, shortest first', short: 'Cover ↑' },
  { value: 'sku', label: 'SKU, A to Z', short: 'SKU' },
]

export const PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50

export interface DeskState {
  /** The pressed ladder parts; empty = all three at-risk levels. */
  levels: AtRiskLevel[]
  where: SupplyWhich | null
  /** The pages that take the next step; empty = all. */
  actsIn: SupplyPage[]
  /** Brand names; '' = the SKUs without a brand. */
  brands: string[]
  q: string
  sort: DeskSort
  page: number
  pageSize: number
}

export const DEFAULT_DESK: DeskState = { levels: [], where: null, actsIn: [], brands: [], q: '', sort: 'level', page: 1, pageSize: DEFAULT_PAGE_SIZE }

/** The address keys this page owns (the `?sku=` window keys are not among them). */
export const DESK_KEYS = ['level', 'where', 'acts', 'brand', 'q', 'sort', 'page', 'pageSize'] as const

const posInt = (v: string | null, fallback: number) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function deskAddress(query: string): DeskState {
  const p = new URLSearchParams(query)
  const named = (p.get('level') ?? '').split(',').map((v) => v.trim().toUpperCase())
  const where = (p.get('where') ?? '').trim().toUpperCase()
  const sort = (p.get('sort') ?? '').trim().toLowerCase()
  const size = posInt(p.get('pageSize'), DEFAULT_PAGE_SIZE)
  const acts = (p.get('acts') ?? '').split(',').map((v) => v.trim().toLowerCase())
  return {
    levels: AT_RISK_LEVELS.filter((l) => named.includes(l)),
    where: (WHERE_LANES as readonly string[]).includes(where) ? (where as SupplyWhich) : null,
    actsIn: SUPPLY_PAGES.filter((x) => acts.includes(x)),
    brands: [...new Set(p.getAll('brand').map((b) => b.trim()))],
    q: (p.get('q') ?? '').trim(),
    sort: (DESK_SORTS as readonly string[]).includes(sort) ? (sort as DeskSort) : 'level',
    page: posInt(p.get('page'), 1),
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE,
  }
}

/** The page's state as an address query: only what differs from the defaults. */
export function deskQuery(s: DeskState): string {
  const p = new URLSearchParams()
  if (s.levels.length) p.set('level', AT_RISK_LEVELS.filter((l) => s.levels.includes(l)).join(','))
  if (s.where) p.set('where', s.where)
  if (s.actsIn.length) p.set('acts', s.actsIn.join(','))
  // One key for each brand: a name may hold a comma.
  for (const b of s.brands) p.append('brand', b)
  if (s.q.trim()) p.set('q', s.q.trim())
  if (s.sort !== 'level') p.set('sort', s.sort)
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== DEFAULT_PAGE_SIZE) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

/** The address names a filter of this page (a link's own filters win over the saved default view). */
export const addressHasDeskKeys = (query: string): boolean => {
  const p = new URLSearchParams(query)
  return DESK_KEYS.some((k) => p.has(k))
}

export const hasFilters = (s: DeskState): boolean => s.levels.length > 0 || s.where !== null || s.actsIn.length > 0 || s.brands.length > 0 || s.q.trim() !== ''

/** The paged list: at-risk levels only (the pressed ones, else all three). */
export function deskListUrl(s: DeskState): string {
  const p = new URLSearchParams({ level: (s.levels.length ? AT_RISK_LEVELS.filter((l) => s.levels.includes(l)) : AT_RISK_LEVELS).join(',') })
  if (s.where) p.set('where', s.where)
  if (s.actsIn.length) p.set('actsIn', s.actsIn.join(','))
  for (const b of s.brands) p.append('brand', b)
  p.set('brands', '1')
  if (s.q.trim()) p.set('q', s.q.trim())
  p.set('sort', s.sort)
  p.set('page', String(s.page))
  p.set('pageSize', String(s.pageSize))
  return `${SUPPLY_PATH}?${p.toString()}`
}

/** Out + Critical + Low. */
export function atRiskCount(counts: Partial<Record<SupplyLevel, number>> | null | undefined): number | null {
  if (!counts) return null
  return AT_RISK_LEVELS.reduce((n, l) => n + (counts[l] ?? 0), 0)
}

export type WhereCounts = Record<SupplyWhich, number | null>

/** The four Where chips (All, Own only, Amazon only, Both) with their at-risk counts; null while not read. */
export function whereChips(counts: WhereCounts): Array<{ value: SupplyWhich | null; label: string; count: number | null }> {
  const all = WHERE_LANES.every((w) => counts[w] != null) ? WHERE_LANES.reduce((n, w) => n + (counts[w] ?? 0), 0) : null
  return [
    { value: null, label: 'All', count: all },
    { value: 'OWN', label: 'Own only', count: counts.OWN },
    { value: 'FBA', label: 'Amazon only', count: counts.FBA },
    { value: 'BOTH', label: 'Both', count: counts.BOTH },
  ]
}

/** The At-risk bar's words: "44 SKUs · 23 out or critical · own 26 · Amazon 9 · both 9" (parts left out while unread). */
export function atRiskSummary(counts: Partial<Record<SupplyLevel, number>> | null, where: WhereCounts) {
  const total = atRiskCount(counts)
  const outOrCritical = counts ? (counts.OUT ?? 0) + (counts.CRITICAL ?? 0) : null
  const lanes = WHERE_LANES.every((w) => where[w] != null)
    ? `own ${where.OWN} · Amazon ${where.FBA} · both ${where.BOTH}`
    : null
  return { total, outOrCritical, lanes }
}

/** The list answer's at-risk SKUs per lane (`countsByWhere`: after the search only, never the level or Where filter) → counts (null while unread). */
export function whereCountsOf(answer: { countsByWhere?: Partial<Record<SupplyWhich, number>> } | null): WhereCounts {
  const n = (w: SupplyWhich) => { const v = answer?.countsByWhere?.[w]; return typeof v === 'number' && Number.isFinite(v) ? v : null }
  return { OWN: n('OWN'), FBA: n('FBA'), BOTH: n('BOTH') }
}

// ── The cards by the page that acts ─────────────────────────────────────────────────────────────────────────────────

/** The page's name on the desk (board X19: Outbound is "Outbound › FBA"). */
export const DESK_PAGE_NAMES: Readonly<Record<SupplyPage, string>> = {
  replenishment: SUPPLY_LABELS.pages.replenishment,
  inbound: SUPPLY_LABELS.pages.inbound,
  stock: SUPPLY_LABELS.pages.stock,
  outbound: `${SUPPLY_LABELS.pages.outbound} › FBA`,
}

/** The phone's short names ("… · FBA 6", board X20). */
export const DESK_PAGE_SHORT: Readonly<Record<SupplyPage, string>> = {
  replenishment: 'Replenishment', inbound: 'Inbound', stock: 'Stock', outbound: 'FBA',
}

/**
 * What the count means on each card. Honest to the read: `countsByPage` counts the at-risk SKUs whose next step is on
 * that page (a step already under way included), so the words say that, not more.
 */
export const DESK_PAGE_WORDS: Readonly<Record<SupplyPage, string>> = {
  replenishment: 'to order or on order',
  inbound: 'arrivals for SKUs at risk',
  stock: 'SKUs to look at in Stock',
  outbound: 'sends to Amazon',
}

/** A card opens its page filtered to what is at risk, where that page has such a filter. */
export const DESK_PAGE_HREFS: Readonly<Record<SupplyPage, string>> = {
  replenishment: '/fulfillment/replenishment',
  inbound: '/fulfillment/inbound?urgent=1',
  stock: `/fulfillment/stock?${withSupplyFilter('', { levels: [...AT_RISK_LEVELS], where: null })}`,
  outbound: '/fulfillment/outbound/fba?view=skus',
}

export const DESK_PAGE_ORDER: readonly SupplyPage[] = ['replenishment', 'inbound', 'stock', 'outbound']

export interface PageCard {
  page: SupplyPage
  name: string
  count: number | null
  words: string
  /** Of `count`, the Out SKUs (red when > 0); null while not read. */
  out: number | null
  href: string
}

export function pageCards(answer: Pick<SupplyListAnswer, 'countsByPage'> & { outByPage?: Partial<Record<SupplyPage, number>> } | null): PageCard[] {
  return DESK_PAGE_ORDER.map((page) => ({
    page,
    name: DESK_PAGE_NAMES[page],
    count: answer?.countsByPage ? answer.countsByPage[page] ?? 0 : null,
    words: DESK_PAGE_WORDS[page],
    out: answer?.outByPage ? answer.outByPage[page] ?? 0 : null,
    href: DESK_PAGE_HREFS[page],
  }))
}

/** The phone's one line: "Replenishment 12 · Inbound 5 · Stock 2 · FBA 6" (null while not read). */
export function pageCardsLine(cards: readonly PageCard[]): string | null {
  if (cards.some((c) => c.count == null)) return null
  return cards.map((c) => `${DESK_PAGE_SHORT[c.page]} ${c.count}`).join(' · ')
}

/** The Acts in filter: each page with its count, as on its card. */
export const actsInOptions = (cards: readonly PageCard[]): Array<{ value: SupplyPage; label: string; count?: number }> =>
  cards.map((c) => ({ value: c.page, label: c.name, ...(c.count != null ? { count: c.count } : {}) }))

/** The Brand filter: the brands of the SKUs at risk; a brand that is chosen stays in the list when no SKU of it is at risk now. */
export function brandOptions(brands: ReadonlyArray<{ name: string; count: number }> | undefined, chosen: readonly string[]): Array<{ value: string; label: string; count?: number }> {
  const known = brands ?? []
  const gone = chosen.filter((b) => !known.some((k) => k.name === b))
  return [
    ...known.map((b) => ({ value: b.name, label: b.name || 'No brand', count: b.count })),
    ...gone.map((b) => ({ value: b, label: b || 'No brand', ...(brands ? { count: 0 } : {}) })),
  ]
}

// ── Sizes under their product (table rules R5) ──────────────────────────────────────────────────────────────────────

/** The server pages by SKU, so a family holds its sizes at risk on this page. */
export const DESK_FAMILY: FamilyRead<SupplyListRow> = { idOf: (r) => r.productId, headOf: (r) => r.parent ?? null }

const coverOf = (s: SupplyStatus) => Math.min(s.coverDays.own ?? Infinity, s.coverDays.fba ?? Infinity)

/** The size that sets the family's row: the worst level, then the shortest cover. */
export const worstSize = <T extends SupplyStatus>(sizes: readonly T[]): T =>
  sizes.reduce((w, s) => (supplySeverity(s.level) - supplySeverity(w.level) || coverOf(s) - coverOf(w)) < 0 ? s : w)

/** The size a row's cells read: its own, or the worst one of the product. */
export const shownSize = (d: FamilyRow<SupplyListRow>): SupplyListRow => (d.kind === 'family' ? worstSize(d.members) : d.row)

/** "worst size M": which size the product's row speaks for. */
export const worstWords = (d: Extract<FamilyRow<SupplyListRow>, { kind: 'family' }>): string => `worst size ${sizeName(worstSize(d.members).sku, d.head.sku)}`

// ── A row ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Own cover: "0 sellable" when Out, else days ("5 d"), else units when nothing sells ("3 u"). */
export function ownCoverWords(s: SupplyStatus): string {
  const own = s.where.own
  if (own.level === 'OUT') return SUPPLY_LABELS.sellable0
  return coverDaysText(own.coverDays) ?? `${Math.max(0, own.units)} u`
}

/** Amazon cover: "—" when not sold through FBA (or not read), "0" when Out, else days or units. */
export function amazonCoverWords(s: SupplyStatus): string {
  const fba = s.where.fba
  if (!fba) return '—'
  if (fba.level === 'OUT') return '0'
  return coverDaysText(fba.coverDays) ?? `${Math.max(0, fba.units)} u`
}

/** The one button's words: the page that acts; null when no page acts (the row only waits, or nothing to do). */
export function actsInWords(s: SupplyStatus): string | null {
  return s.next.page && s.next.href ? DESK_PAGE_NAMES[s.next.page] : null
}

/** "Send 25 units": a row whose next step is a send to Amazon does it here in one press; null = the row links to its page. */
export function sendPress(s: SupplyStatus): { label: string; shown: number | null; productIds: string[] } | null {
  const { inDrafts, sendQty } = s.pipeline.fba
  if (s.next.page !== 'outbound' || s.next.waits || !isAtRisk(s.level)) return null
  const productIds = [s.productId]
  // The draft it is in may hold more SKUs: no number is named for it.
  if (inDrafts > 0) return { label: 'Continue the draft', shown: null, productIds }
  return sendQty !== null && sendQty > 0 ? { ...needPress({ units: sendQty, productIds }, []), productIds } : null
}

/** Under the next step: the rule that set the level ("cover 4 d ≤ ½ lead time 9 d"), the words the server gives. */
export const nextSubWords = (s: SupplyStatus): string => s.rule

/** "1–50 of 44" style range is the footer's; the phone's count line is "7 of 44". */
export function shownWords(shown: number, total: number | null): string {
  return total == null ? 'Reading…' : `${shown} of ${total}`
}

// ── Export ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const CSV_COLUMNS: ReadonlyArray<{ header: string; value: (s: SupplyStatus) => string | number }> = [
  { header: 'SKU', value: (s) => s.sku },
  { header: 'Product', value: (s) => s.name ?? '' },
  { header: 'Level', value: (s) => SUPPLY_LABELS.levels[s.level] },
  { header: 'Where', value: (s) => SUPPLY_LABELS.where[s.where.which] },
  { header: 'Own cover', value: ownCoverWords },
  { header: 'Amazon cover', value: amazonCoverWords },
  { header: 'Next step', value: (s) => s.next.words },
  { header: 'Late', value: (s) => (s.next.late ? 'yes' : '') },
  { header: 'Waits', value: (s) => (s.next.waits ? 'yes' : '') },
  { header: 'Acts in', value: (s) => actsInWords(s) ?? '' },
  { header: 'Rule', value: (s) => s.rule },
]

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function deskCsv(rows: readonly SupplyStatus[]): string {
  return [CSV_COLUMNS.map((c) => csvCell(c.header)).join(','), ...rows.map((r) => CSV_COLUMNS.map((c) => csvCell(c.value(r))).join(','))].join('\r\n')
}

// ── The menu badge ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The menu's "Supply desk 23": Out + Critical over every judged SKU (one read, `pageSize=1`). */
export const DESK_COUNT_URL = `${SUPPLY_PATH}?pageSize=1`
