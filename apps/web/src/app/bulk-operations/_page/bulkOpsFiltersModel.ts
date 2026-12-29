/**
 * Bulk operations › Edit in bulk — the tiles, the filter chips and the page banner (plan §3.3–§3.5, board "Edit in bulk",
 * P3 P2-4). Pure: the words and the rules, tested in Node; `BulkOpsFilters.tsx` draws them with the DS parts.
 * Every number is the server's (`totals`, over every page of the current filters); a failed read shows "—", never 0.
 */
import { channelLabel } from '@nexus/shared/channel-label'
import { STATUS_WORDS } from '../_sheet/catalogueSheetModel'
import type { BulkOpsQuery, BulkOpsFilterKey, ListedFilter } from './bulkOpsQuery'

/** The Shared product tiles' counts (`totals` of the read, `scope: 'master'`). */
export interface SharedTotals { families: number; variants: number; missingRequired: number; noBasePrice: number; inactive: number }

/** A channel × market view's tile counts (`totals` of the read, `scope: 'channel'`, API-3). */
export interface ChannelTotals { families: number; variants: number; listedHere: number; notListedHere: number; waitingForPublish: number; blocked: number }

export type TileKey = 'products' | 'missing' | 'nobase' | 'inactive' | 'listed' | 'notlisted' | 'waiting' | 'blocked'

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

/**
 * A channel view's four tiles (plan §3.3, board "Amazon IT"): Listed here · Not listed here · Waiting for Publish · Blocked, each a
 * filter (`listed=`, one at a time). The server filters by the same rule it counts with, so a press shows as many as the tile says.
 */
export function channelTiles(query: BulkOpsQuery, read: { loading: boolean; failed: boolean; totals: ChannelTotals | null }): TileModel[] {
  const show = (count: (t: ChannelTotals) => number) => read.failed ? '—' : read.loading || !read.totals ? null : n(count(read.totals))
  const of = read.totals && !read.failed && !read.loading ? `of ${n(read.totals.families)} ${read.totals.families === 1 ? 'product' : 'products'}` : 'products'
  return [
    {
      key: 'listed', label: 'Listed here', value: show((t) => t.listedHere), hint: of,
      active: query.listed === 'yes', title: query.listed === 'yes' ? 'Show every product again' : 'Show only the products listed here',
      next: (q) => ({ listed: q.listed === 'yes' ? null : 'yes' }),
    },
    {
      key: 'notlisted', label: 'Not listed here', value: show((t) => t.notListedHere), hint: 'start them with Publish…',
      active: query.listed === 'no', title: query.listed === 'no' ? 'Show every product again' : 'Show only the products not listed here',
      next: (q) => ({ listed: q.listed === 'no' ? null : 'no' }),
    },
    {
      key: 'waiting', label: 'Waiting for Publish', value: show((t) => t.waitingForPublish), hint: 'saved in Nexus, not sent', accent: 'var(--nds-info)',
      active: query.listed === 'waiting', title: query.listed === 'waiting' ? 'Show every product again' : 'Show only the products that wait for Publish',
      next: (q) => ({ listed: q.listed === 'waiting' ? null : 'waiting' }),
    },
    {
      key: 'blocked', label: 'Blocked', value: show((t) => t.blocked), hint: 'something is missing', accent: 'var(--nds-danger)',
      active: query.listed === 'blocked', title: query.listed === 'blocked' ? 'Show every product again' : 'Show only the products that cannot be published here',
      next: (q) => ({ listed: q.listed === 'blocked' ? null : 'blocked' }),
    },
  ]
}

/** "Listing here" in words. */
export const LISTED_WORDS: Record<ListedFilter, string> = { yes: 'Listed', no: 'Not listed', waiting: 'Waiting for Publish', blocked: 'Blocked' }

/** "Price here" in words. A price that a formula makes is neither. */
export const FOLLOWS_WORDS: Record<'yes' | 'no', string> = { yes: 'The base price', no: 'A price of its own' }

export interface FilterChipModel {
  key: string
  words: string
  /** The address patch that takes this one value off. */
  remove: Partial<Pick<BulkOpsQuery, BulkOpsFilterKey>>
}

/** The stock levels in words: the products list's rule (low is 1 to 5 units, lead ruling 12-08). */
export const STOCK_WORDS: Record<string, string> = { in: 'In stock', low: 'Low (1–5)', out: 'Out' }

/** "eBay · IT" — a channel × market coordinate (`EBAY:IT`) as the page names it. */
export function coordinateLabel(coordinate: string): string {
  const [channel, market] = coordinate.split(':')
  return `${channelLabel(channel)} · ${market}`
}

/** "€50", "€49.90". */
export const euros = (n: number) => `€${Number.isInteger(n) ? n.toLocaleString('en') : n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** "€50 – €300", "from €50", "up to €300"; `null` without a bound. */
export function priceRangeWords(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null) return `${euros(min)} – ${euros(max)}`
  if (min !== null) return `from ${euros(min)}`
  if (max !== null) return `up to ${euros(max)}`
  return null
}

/** One chip per value that filters ("Brand: Acme"), in the bar's order; each ✕ takes that value off. */
export function filterChips(query: BulkOpsQuery, typeLabel: (code: string) => string = (code) => code): FilterChipModel[] {
  const price = priceRangeWords(query.priceMin, query.priceMax)
  return [
    ...query.brands.map((brand) => ({ key: `brand:${brand}`, words: `Brand: ${brand}`, remove: { brands: query.brands.filter((b) => b !== brand) } })),
    ...query.types.map((type) => ({ key: `type:${type}`, words: `Product type: ${typeLabel(type)}`, remove: { types: query.types.filter((t) => t !== type) } })),
    ...(query.status ? [{ key: 'status', words: `Status: ${STATUS_WORDS[query.status] ?? query.status}`, remove: { status: null } }] : []),
    ...query.listedOn.map((c) => ({ key: `listed:${c}`, words: `Listed on: ${coordinateLabel(c)}`, remove: { listedOn: query.listedOn.filter((x) => x !== c) } })),
    ...query.stock.map((level) => ({ key: `stock:${level}`, words: `Stock: ${STOCK_WORDS[level]}`, remove: { stock: query.stock.filter((x) => x !== level) } })),
    ...(query.listed ? [{ key: 'listed-here', words: `Listing here: ${LISTED_WORDS[query.listed]}`, remove: { listed: null } }] : []),
    ...(query.follows ? [{ key: 'follows', words: `Price here: ${FOLLOWS_WORDS[query.follows]}`, remove: { follows: null } }] : []),
    ...(query.missing ? [{ key: 'missing', words: 'Missing required', remove: { missing: false } }] : []),
    ...(price ? [{ key: 'price', words: `Base price: ${price}`, remove: { priceMin: null, priceMax: null } }] : []),
    ...(query.noBase ? [{ key: 'nobase', words: 'No base price', remove: { noBase: false } }] : []),
  ]
}

/** How many of the bar's own fields filter (its Clear is held at 0). The tiles' filters count: they are the same fields. */
export function fieldFilterCount(query: BulkOpsQuery): number {
  return (query.brands.length ? 1 : 0) + (query.types.length ? 1 : 0) + (query.status ? 1 : 0) + (query.missing ? 1 : 0) + (query.noBase ? 1 : 0)
    + (query.listedOn.length ? 1 : 0) + (query.listed ? 1 : 0) + (query.follows ? 1 : 0) + (query.stock.length ? 1 : 0) + (query.priceMin !== null || query.priceMax !== null ? 1 : 0)
}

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
