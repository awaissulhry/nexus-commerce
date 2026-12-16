/**
 * ISR v2 ST-1 — Stock addresses, as pure functions (P2 §3b). No React, no Next: the tests import it in Node.
 *
 *   PRODUCT_WINDOW                     the area's ONE window: `?product=<sku>&tab=` (S03*), shared WindowHost spec
 *   parseOverviewParams(search)        the Overview's state from its address (q, layout, view, location, abc,
 *                                      fulfilment, sort, page, pageSize); the old StockWorkspace keys still read
 *   legacyStatusLevels(search)         an old stock-status filter as the supply Status filter's levels (SK-4b)
 *   serializeOverviewParams(state)     back to a query string; defaults are left out, so a plain visit stays `/fulfillment/stock`
 *
 * Old keys (the 12-09 StockWorkspace and the links into it), read and never written again:
 *   `?search=`             → `q`
 *   `?view=table|matrix|cards` (the old layout switch) → `layout`; any other `view` is a saved view
 *   `?abcClass=`           → `abc`
 *   `?fulfillmentMethod=`  → `fulfilment`
 *   `?status=OUT_OF_STOCK|CRITICAL|LOW|IN_STOCK` and `?outOfStock=true` (Fulfillment home's "out of stock" link)
 *                          → the supply Status filter `supply=OUT|CRITICAL|LOW|OK` (SK-4b: the Status chip is the supply
 *                            status; the old stock-status read is gone)
 */
import type { SupplyLevel } from '@nexus/shared/supply-status'
import { toParams, type SearchInput, type WindowSpec } from '../../_area/window/windowParam'

/** The window's tabs (boards S03, S03b, S03c): a product's six, and a parent's Sizes. */
export const PRODUCT_WINDOW_TABS = ['stock', 'reserved', 'channels', 'movements', 'lots', 'cost', 'sizes'] as const
export type ProductWindowTab = (typeof PRODUCT_WINDOW_TABS)[number]

/** The Stock window (S03*): `?product=<sku>&tab=<tab>`. */
export const PRODUCT_WINDOW: WindowSpec = { key: 'product', tabKey: 'tab' }

/** A window tab from the address; anything else → the first tab. */
export function parseProductTab(value: string | null | undefined): ProductWindowTab {
  const v = (value ?? '').trim().toLowerCase()
  return (PRODUCT_WINDOW_TABS as readonly string[]).includes(v) ? (v as ProductWindowTab) : 'stock'
}

export const OVERVIEW_LAYOUTS = ['table', 'matrix', 'cards'] as const
export type OverviewLayout = (typeof OVERVIEW_LAYOUTS)[number]

/** An old stock-status filter (`status=`) → the supply level it became (SK-4b). */
const LEGACY_STATUS_LEVEL: Readonly<Record<string, SupplyLevel>> = { OUT_OF_STOCK: 'OUT', CRITICAL: 'CRITICAL', LOW: 'LOW', IN_STOCK: 'OK' }

export const ABC_CLASSES = ['A', 'B', 'C', 'D'] as const
export type AbcClass = (typeof ABC_CLASSES)[number]

export const FULFILMENT_METHODS = ['FBA', 'FBM'] as const
export type FulfilmentMethod = (typeof FULFILMENT_METHODS)[number]

/**
 * The Overview's orders (ST-2, board S01 "Sort: Product A–Z"). `product` is the server's own order (parents first, then
 * SKU A–Z) and the default; the others order the rows of the page on screen (the API has no sort), a family's sizes
 * staying under their parent.
 */
export const OVERVIEW_SORTS = ['product', 'on-hand', 'available', 'value', 'last-move'] as const
export type OverviewSort = (typeof OVERVIEW_SORTS)[number]

/** The shared grid footer's choices (DESIGN-BRIEF Addendum 1). */
export const OVERVIEW_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_OVERVIEW_PAGE_SIZE = 200

export interface OverviewParams {
  q: string
  layout: OverviewLayout
  /** A saved view's id; '' = none chosen (the default view applies). */
  view: string
  /** Location codes (IT-MAIN, IT-RICCIONE …). */
  location: string[]
  abc: AbcClass[]
  fulfilment: FulfilmentMethod[]
  sort: OverviewSort
  page: number
  pageSize: number
}

export const DEFAULT_OVERVIEW_PARAMS: OverviewParams = {
  q: '', layout: 'table', view: '', location: [], abc: [], fulfilment: [], sort: 'product', page: 1,
  pageSize: DEFAULT_OVERVIEW_PAGE_SIZE,
}

/** A comma list, trimmed, de-duplicated, in first-seen order. */
function list(value: string | null): string[] {
  if (!value) return []
  return [...new Set(value.split(',').map(v => v.trim()).filter(Boolean))]
}

/** The values of `allowed` named in a comma list, in the list's order (case ignored); the rest dropped. */
function pick<T extends string>(value: string | null, allowed: readonly T[]): T[] {
  const out: T[] = []
  for (const raw of list(value)) {
    const hit = allowed.find(a => a.toLowerCase() === raw.toLowerCase().replace(/[\s-]/g, '_'))
    if (hit && !out.includes(hit)) out.push(hit)
  }
  return out
}

function positive(value: string | null, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

export function parseOverviewParams(search: SearchInput): OverviewParams {
  const p = toParams(search)
  const rawView = (p.get('view') ?? '').trim()
  const oldLayout = (OVERVIEW_LAYOUTS as readonly string[]).includes(rawView.toLowerCase())
  const layoutValue = (p.get('layout') ?? (oldLayout ? rawView : '')).trim().toLowerCase()
  const pageSize = positive(p.get('pageSize'), DEFAULT_OVERVIEW_PAGE_SIZE)
  const sort = (p.get('sort') ?? '').trim().toLowerCase()
  return {
    q: (p.get('q') ?? p.get('search') ?? '').trim(),
    layout: (OVERVIEW_LAYOUTS as readonly string[]).includes(layoutValue) ? (layoutValue as OverviewLayout) : 'table',
    view: oldLayout ? '' : rawView,
    location: list(p.get('location')),
    abc: pick(p.get('abc') ?? p.get('abcClass'), ABC_CLASSES),
    fulfilment: pick(p.get('fulfilment') ?? p.get('fulfillmentMethod'), FULFILMENT_METHODS),
    sort: (OVERVIEW_SORTS as readonly string[]).includes(sort) ? (sort as OverviewSort) : 'product',
    page: positive(p.get('page'), 1),
    pageSize: (OVERVIEW_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_OVERVIEW_PAGE_SIZE,
  }
}

/** Keys this file owns (old ones included): written fresh by `serializeOverviewParams`, every other key kept. */
const OWN_KEYS = [
  'q', 'layout', 'view', 'location', 'status', 'abc', 'fulfilment', 'sort', 'page', 'pageSize',
  'search', 'abcClass', 'fulfillmentMethod', 'outOfStock',
] as const

/**
 * The query for `state`, on top of `keep` (the window's keys and any other key stay). Defaults are left out; old keys
 * are never written. Returns the query without '?', '' when empty.
 */
export function serializeOverviewParams(state: OverviewParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  if (state.q) p.set('q', state.q)
  if (state.layout !== 'table') p.set('layout', state.layout)
  if (state.view) p.set('view', state.view)
  if (state.location.length) p.set('location', state.location.join(','))
  if (state.abc.length) p.set('abc', state.abc.join(','))
  if (state.fulfilment.length) p.set('fulfilment', state.fulfilment.join(','))
  if (state.sort !== 'product') p.set('sort', state.sort)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== DEFAULT_OVERVIEW_PAGE_SIZE) p.set('pageSize', String(state.pageSize))
  return p.toString()
}

/** The address carries an old key: the page replaces it once with the new spelling (`router.replace`). */
export function hasLegacyOverviewKeys(search: SearchInput): boolean {
  const p = toParams(search)
  const view = (p.get('view') ?? '').trim().toLowerCase()
  return ['search', 'abcClass', 'fulfillmentMethod', 'outOfStock', 'status'].some(key => p.has(key))
    || (OVERVIEW_LAYOUTS as readonly string[]).includes(view)
}

/**
 * How many filters narrow the list (S01: the count Clear acts on): the search, location, ABC and fulfilment
 * each count once. ABC and fulfilment count too (the old page left them out, ST-1 §6.2 #10).
 */
export function overviewFiltersOn(state: OverviewParams): number {
  return [state.q, state.location.length, state.abc.length, state.fulfilment.length].filter(Boolean).length
}

/** Clear: the search and every filter off, back to the first page; layout, sort, rows per page and the view stay. */
export function clearedOverview(state: OverviewParams): OverviewParams {
  return { ...state, q: '', location: [], abc: [], fulfilment: [], page: 1 }
}

/** The supply levels an old address asks for (`status=`, `outOfStock=true`), once each; [] when none. */
export function legacyStatusLevels(search: SearchInput): SupplyLevel[] {
  const p = toParams(search)
  const out: SupplyLevel[] = []
  for (const raw of list(p.get('status'))) {
    const level = LEGACY_STATUS_LEVEL[raw.toUpperCase().replace(/[\s-]/g, '_')]
    if (level && !out.includes(level)) out.push(level)
  }
  if (p.get('outOfStock') === 'true' && !out.includes('OUT')) out.push('OUT')
  return out
}

/**
 * The address carries Overview state (any of its keys, old ones included). A saved default view is applied only to a
 * bare address: a link with filters beats the default (S01c).
 */
export function hasOverviewState(search: SearchInput): boolean {
  const p = toParams(search)
  return OWN_KEYS.some(key => p.has(key))
}
