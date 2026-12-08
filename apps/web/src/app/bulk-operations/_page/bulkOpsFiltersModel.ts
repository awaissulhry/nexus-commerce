/**
 * Bulk operations › Edit in bulk — the tiles, the filter chips and the page banner (plan §3.3–§3.5, board "Edit in bulk",
 * P3 P2-4). Pure: the words and the rules, tested in Node; `BulkOpsFilters.tsx` draws them with the DS parts.
 * Every number is the server's (`totals`, over every page of the current filters); a failed read shows "—", never 0.
 */
import { STATUS_WORDS } from '../_sheet/catalogueSheetModel'
import type { BulkOpsQuery, BulkOpsFilterKey } from './bulkOpsQuery'

/** The Shared product tiles' counts (`totals` of the read, `scope: 'master'`). */
export interface SharedTotals { families: number; variants: number; missingRequired: number; noBasePrice: number; inactive: number }

export type TileKey = 'products' | 'missing' | 'nobase' | 'inactive'

export interface TileModel {
  key: TileKey
  label: string
  /** The server's count, "—" on a failed read, `null` while it loads. */
  value: string | null
  hint: string
  /** The label's status dot (a DS colour token). */
  accent?: string
  active: boolean
  /** The tile's tip: what a press does. */
  title: string
  /** The address after a press: the tile on, or off again. */
  next: (query: BulkOpsQuery) => Partial<Pick<BulkOpsQuery, BulkOpsFilterKey>>
}

const n = (value: number) => value.toLocaleString('en')

/** The four Shared product tiles, each a filter (plan §3.3): Products · Missing required · No base price · Inactive. */
export function sharedTiles(query: BulkOpsQuery, read: { loading: boolean; failed: boolean; totals: SharedTotals | null }): TileModel[] {
  const show = (count: (t: SharedTotals) => number) => read.failed ? '—' : read.loading || !read.totals ? null : n(count(read.totals))
  const inactive = query.status === 'INACTIVE'
  const none = !query.missing && !query.noBase && !inactive
  return [
    {
      key: 'products', label: 'Products', value: show((t) => t.families),
      hint: read.totals && !read.failed && !read.loading ? `${n(read.totals.variants)} ${read.totals.variants === 1 ? 'variant' : 'variants'}` : 'variants',
      active: none, title: 'Show every product (the tiles\' filters off)',
      next: (q) => ({ missing: false, noBase: false, ...(q.status === 'INACTIVE' ? { status: null } : {}) }),
    },
    {
      key: 'missing', label: 'Missing required', value: show((t) => t.missingRequired), hint: 'families', accent: 'var(--nds-warning)',
      active: query.missing, title: query.missing ? 'Show every product again' : 'Show only the products that miss a required value',
      next: (q) => ({ missing: !q.missing }),
    },
    {
      key: 'nobase', label: 'No base price', value: show((t) => t.noBasePrice), hint: 'families', accent: 'var(--nds-danger)',
      active: query.noBase, title: query.noBase ? 'Show every product again' : 'Show only the products that sell with no base price',
      next: (q) => ({ noBase: !q.noBase }),
    },
    {
      key: 'inactive', label: 'Inactive', value: show((t) => t.inactive), hint: 'families',
      active: inactive, title: inactive ? 'Show every status again' : 'Show only the inactive products',
      next: (q) => ({ status: q.status === 'INACTIVE' ? null : 'INACTIVE' }),
    },
  ]
}


export interface FilterChipModel {
  key: string
  words: string
  /** The address patch that takes this one value off. */
  remove: Partial<Pick<BulkOpsQuery, BulkOpsFilterKey>>
}

/** One chip per value that filters ("Brand: Acme"), in the bar's order; each ✕ takes that value off. */
export function filterChips(query: BulkOpsQuery, typeLabel: (code: string) => string = (code) => code): FilterChipModel[] {
  return [
    ...query.brands.map((brand) => ({ key: `brand:${brand}`, words: `Brand: ${brand}`, remove: { brands: query.brands.filter((b) => b !== brand) } })),
    ...query.types.map((type) => ({ key: `type:${type}`, words: `Product type: ${typeLabel(type)}`, remove: { types: query.types.filter((t) => t !== type) } })),
    ...(query.status ? [{ key: 'status', words: `Status: ${STATUS_WORDS[query.status] ?? query.status}`, remove: { status: null } }] : []),
    ...(query.missing ? [{ key: 'missing', words: 'Missing required', remove: { missing: false } }] : []),
    ...(query.noBase ? [{ key: 'nobase', words: 'No base price', remove: { noBase: false } }] : []),
  ]
}

/** How many of the bar's own fields filter (its Clear is held at 0). The tiles' filters count: they are the same fields. */
export function fieldFilterCount(query: BulkOpsQuery): number {
  return (query.brands.length ? 1 : 0) + (query.types.length ? 1 : 0) + (query.status ? 1 : 0) + (query.missing ? 1 : 0) + (query.noBase ? 1 : 0)
}

/** Filters the read cannot do yet: drawn in the bar, held with this reason (lead ruling PAGE-2, 12-08). */
export const NEXT_STEP = 'Comes in the next step.'

/**
 * P3 P2-4 — the true reach of a change: the sheet edits the families on this page only. Shown when more match the
 * filters than the page holds: "Changes here reach the 25 families on this page." · "315 more match your filters."
 */
export function reachBanner(onPage: number, matching: number | null): { title: string; description: string } | null {
  if (matching == null || onPage <= 0 || matching <= onPage) return null
  const more = matching - onPage
  return {
    title: `Changes here reach the ${n(onPage)} ${onPage === 1 ? 'family' : 'families'} on this page.`,
    description: `${n(more)} more ${more === 1 ? 'matches' : 'match'} your filters.`,
  }
}
