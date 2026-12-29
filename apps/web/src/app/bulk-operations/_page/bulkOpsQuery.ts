/**
 * Bulk operations › Edit in bulk — the page's state in its address (contract C5, `docs/bulk-operations/BUILD-SPEC.md`):
 *
 *   /bulk-operations?scope=master|EBAY:IT[:accountId]&market=IT&locale=it&page=1&limit=25&q=…&status=…&types=…&brands=…&listed=…
 *                   &missing=1&nobase=1   (PAGE-2: the tiles "Missing required" and "No base price")
 *                   &listedOn=EBAY:IT,…&priceMin=50&priceMax=300&stock=in,low   (PAGE-2b)
 *
 * Pure (no React, no window): the tests import it in Node. The page writes it back with `replaceState` (no reload). A
 * change of scope, page, search or a filter gives the sheet a new key (`bulkOpsSheetKey`), so the sheet starts again
 * and its undo history resets, as the studio's does when its scope changes.
 *
 * An old link keeps working: `?channel=amazon|ebay&marketplace=IT` (the flat-file host's address) names that channel view,
 * `productType=` the product type filter.
 */
import { DEFAULT_FAMILY_PAGE_SIZE, FAMILY_PAGE_SIZES } from '@/design-system/grid/sheet/sheetPagerModel'

export type BulkOpsScope =
  | { kind: 'master' }
  | { kind: 'channel'; channel: string; market: string; accountId: string | null }

export const PRODUCT_STATUSES = ['ACTIVE', 'DRAFT', 'INACTIVE'] as const
export type ProductStatusFilter = (typeof PRODUCT_STATUSES)[number]

/** Listed here · not listed here · waits for Publish · cannot be published: the server's `listed=`. */
export const LISTED_FILTERS = ['yes', 'no', 'waiting', 'blocked'] as const
export type ListedFilter = (typeof LISTED_FILTERS)[number]
export const listedFilter = (value: string | null | undefined): ListedFilter | null => LISTED_FILTERS.find((one) => one === value) ?? null

export interface BulkOpsQuery {
  scope: BulkOpsScope
  /** The Shared product's market (its prices and its default language); `null` = the page chooses (the last one used). */
  market: string | null
  /** The content language; `null` = the business's source language. */
  locale: string | null
  /** 1 and up. */
  page: number
  /** Families per page: one of the DS family pager's sizes (10 · 25 · 50 · 100). */
  limit: number
  /** Server search: a family by its root's or a variation's SKU, name, GTIN or EAN. */
  q: string
  status: ProductStatusFilter | null
  types: string[]
  brands: string[]
  /** A channel view's tiles and "Listing here": one of `LISTED_FILTERS`. */
  listed: ListedFilter | null
  /** A channel view, "Price follows base": a row that sells here follows the base price (`yes`) or has its own (`no`) (read: `priceFollows=`). */
  follows: 'yes' | 'no' | null
  /** Tile / toggle "Missing required": families with a row that misses a required value (read: `readiness=missing`). */
  missing: boolean
  /** Tile "No base price": families with a row that sells and has no base price (read: `basePrice=none`). */
  noBase: boolean
  /** "Listed on": channel × market coordinates (`EBAY:IT`); a family listed on any of them (read: `listedOn=`). */
  listedOn: string[]
  /** The base price range, inclusive (read: `priceMin` / `priceMax`); `null` = no bound. */
  priceMin: number | null
  priceMax: number | null
  /** Stock: in · low (up to the product's own limit) · out, the products list's rule (read: `stock=`). */
  stock: StockLevel[]
}

export const STOCK_LEVELS = ['in', 'low', 'out'] as const
export type StockLevel = (typeof STOCK_LEVELS)[number]

export const DEFAULT_BULK_OPS_QUERY: BulkOpsQuery = {
  scope: { kind: 'master' }, market: null, locale: null, page: 1, limit: DEFAULT_FAMILY_PAGE_SIZE,
  q: '', status: null, types: [], brands: [], listed: null, follows: null, missing: false, noBase: false, listedOn: [], priceMin: null, priceMax: null, stock: [],
}

const COORDINATE = /^[A-Z_]{2,20}:[A-Z]{2,8}$/
/** A price bound: a number of 0 or more ("49,90" is 49.9); anything else is no bound. */
export function priceBound(value: string | null | undefined): number | null {
  const text = (value ?? '').trim().replace(',', '.')
  if (!text) return null
  const n = Number(text)
  return Number.isFinite(n) && n >= 0 ? n : null
}

const MARKET = /^[A-Z]{2,8}$/
const CHANNEL = /^[A-Z_]{2,20}$/
const LOCALE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/

const list = (value: string | null): string[] => [...new Set((value ?? '').split(',').map((part) => part.trim()).filter(Boolean))]
const upper = (value: string | null | undefined) => (value ?? '').trim().toUpperCase()

function parseScope(params: URLSearchParams): BulkOpsScope {
  const scope = params.get('scope')
  if (scope && scope.toLowerCase() !== 'master') {
    const [channel, market, ...account] = scope.split(':')
    const accountId = account.join(':').trim()
    if (CHANNEL.test(upper(channel)) && MARKET.test(upper(market))) return { kind: 'channel', channel: upper(channel), market: upper(market), accountId: accountId || null }
    return { kind: 'master' }
  }
  if (scope) return { kind: 'master' }
  // The old flat-file address: `?channel=amazon&marketplace=IT`.
  const channel = upper(params.get('channel'))
  const market = upper(params.get('marketplace'))
  if (CHANNEL.test(channel) && MARKET.test(market)) return { kind: 'channel', channel, market, accountId: null }
  return { kind: 'master' }
}

export function parseBulkOpsQuery(params: URLSearchParams): BulkOpsQuery {
  const page = Number(params.get('page'))
  const limit = Number(params.get('limit'))
  const market = upper(params.get('market'))
  const locale = (params.get('locale') ?? '').trim().toLowerCase()
  const status = upper(params.get('status'))
  const listed = params.get('listed')
  return {
    scope: parseScope(params),
    market: MARKET.test(market) ? market : null,
    locale: LOCALE.test(locale) ? locale : null,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    limit: (FAMILY_PAGE_SIZES as readonly number[]).includes(limit) ? limit : DEFAULT_FAMILY_PAGE_SIZE,
    q: (params.get('q') ?? '').trim(),
    status: (PRODUCT_STATUSES as readonly string[]).includes(status) ? (status as ProductStatusFilter) : null,
    types: list(params.get('types') ?? params.get('productType')),
    brands: list(params.get('brands')),
    listed: listedFilter(listed),
    follows: params.get('follows') === 'yes' ? 'yes' : params.get('follows') === 'no' ? 'no' : null,
    missing: params.get('missing') === '1',
    noBase: params.get('nobase') === '1',
    listedOn: list(params.get('listedOn')).map((c) => c.toUpperCase()).filter((c) => COORDINATE.test(c)),
    ...priceRange(priceBound(params.get('priceMin')), priceBound(params.get('priceMax'))),
    stock: list(params.get('stock')).filter((level): level is StockLevel => (STOCK_LEVELS as readonly string[]).includes(level)),
  }
}

/** A range whose bounds cross is no range: both bounds are dropped rather than one guessed. */
function priceRange(min: number | null, max: number | null): { priceMin: number | null; priceMax: number | null } {
  return min !== null && max !== null && min > max ? { priceMin: null, priceMax: null } : { priceMin: min, priceMax: max }
}

/** The address of a state: only what differs from the default, in a fixed order (so one state has one address). */
export function serializeBulkOpsQuery(query: BulkOpsQuery): string {
  const params = new URLSearchParams()
  if (query.scope.kind === 'channel') params.set('scope', [query.scope.channel, query.scope.market, ...(query.scope.accountId ? [query.scope.accountId] : [])].join(':'))
  if (query.market) params.set('market', query.market)
  if (query.locale) params.set('locale', query.locale)
  if (query.page > 1) params.set('page', String(query.page))
  if (query.limit !== DEFAULT_FAMILY_PAGE_SIZE) params.set('limit', String(query.limit))
  if (query.q) params.set('q', query.q)
  if (query.status) params.set('status', query.status)
  if (query.types.length) params.set('types', query.types.join(','))
  if (query.brands.length) params.set('brands', query.brands.join(','))
  if (query.listed) params.set('listed', query.listed)
  if (query.follows) params.set('follows', query.follows)
  if (query.missing) params.set('missing', '1')
  if (query.noBase) params.set('nobase', '1')
  if (query.listedOn.length) params.set('listedOn', query.listedOn.join(','))
  if (query.priceMin !== null) params.set('priceMin', String(query.priceMin))
  if (query.priceMax !== null) params.set('priceMax', String(query.priceMax))
  if (query.stock.length) params.set('stock', query.stock.join(','))
  return params.toString()
}

/** Everything that makes a new sheet: a change of any of these starts the sheet again (and resets its undo). */
export function bulkOpsSheetKey(query: BulkOpsQuery, market: string, locale: string): string {
  return JSON.stringify([query.scope, market, locale, query.page, query.limit, query.q, query.status, query.types, query.brands, query.listed, query.follows, query.missing, query.noBase, query.listedOn, query.priceMin, query.priceMax, query.stock])
}

/** A new search or filter starts on page 1: page 3 of the old result means nothing in the new one. */
export type BulkOpsFilterKey = 'q' | 'status' | 'types' | 'brands' | 'listed' | 'follows' | 'missing' | 'noBase' | 'listedOn' | 'priceMin' | 'priceMax' | 'stock'
export function withFilters(query: BulkOpsQuery, patch: Partial<Pick<BulkOpsQuery, BulkOpsFilterKey>>): BulkOpsQuery {
  return { ...query, ...patch, page: 1 }
}

/** No filter at all (the search stays unless `search` is true): the bar's Clear, the chips' "Clear all". */
export function withoutFilters(query: BulkOpsQuery, search = false): BulkOpsQuery {
  return withFilters(query, { status: null, types: [], brands: [], listed: null, follows: null, missing: false, noBase: false, listedOn: [], priceMin: null, priceMax: null, stock: [], ...(search ? { q: '' } : {}) })
}

/** A search or a filter narrows the families (the empty sheet then offers to clear them). */
export const filtersOn = (query: BulkOpsQuery): boolean =>
  !!(query.q || query.status || query.types.length || query.brands.length || query.listed || query.follows || query.missing || query.noBase
    || query.listedOn.length || query.priceMin !== null || query.priceMax !== null || query.stock.length)
