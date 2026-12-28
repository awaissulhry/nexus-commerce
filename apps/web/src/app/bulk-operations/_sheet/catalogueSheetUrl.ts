/**
 * The bulk sheet's read address (contract C2): `GET /api/products/studio/sheet`, the studio's own read for a page of
 * families. Pure: the API's base address is passed in, so the tests run in Node.
 *
 * Two rules from the read's PR (API-2 #3048, lead notes in START-BO-PAGE.md):
 *   - always `columns=`: the plain all-columns answer is about 20 MB. `useMasterSheet` adds `cells=compact&patches=pooled`
 *     to the page read itself (`compactSheetUrl`); the read-back after a lost answer is small and goes plain, as the
 *     studio's does;
 *   - the read-back (`rootIds`) carries the SAME scope and the SAME `columns=` as the page (contract C3): a read-back
 *     without `columns=` would return every column. Page and filters are left out there: the read ignores them.
 *
 * PAGE-3: a channel view adds `channel=` (and `accountId=` when one is chosen) to the scope, on the page and on the
 * read-back alike (API-3 #3052).
 */
import type { ListedFilter } from '../_page/bulkOpsQuery'

export interface CatalogueSheetAddress {
  /** The API's base address (`getBackendUrl()`). */
  base: string
  /** PAGE-3: one channel × market (`EBAY`); absent = the Shared product scope. `market` is then the channel's market. */
  channel?: string | null
  /** PAGE-3: the channel's account; absent = its primary (the API's own default). */
  accountId?: string | null
  /** PAGE-3, channel view: families with (`yes`) or without (`no`) a main listing here. */
  listed?: ListedFilter | null
  /** Channel view: rows that sell here at the base price (`yes`) or at their own (`no`). */
  follows?: 'yes' | 'no' | null
  market: string
  locale: string
  page: number
  /** Families per page (1–100). */
  limit: number
  search?: string
  status?: string | null
  productTypes?: readonly string[]
  brands?: readonly string[]
  /** Tile "Missing required" (`readiness=missing`, read in this sheet's language). */
  missing?: boolean
  /** Tile "No base price" (`basePrice=none`). */
  noBase?: boolean
  /** PAGE-2b: listed on any of these channel × market coordinates (`EBAY:IT`). */
  listedOn?: readonly string[]
  /** PAGE-2b: the base price range, inclusive. */
  priceMin?: number | null
  priceMax?: number | null
  /** PAGE-2b: stock levels (the products list's rule). */
  stock?: readonly string[]
  columns: readonly string[]
}

function scopeParams(a: CatalogueSheetAddress): URLSearchParams {
  const params = new URLSearchParams()
  if (a.channel) params.set('channel', a.channel)
  if (a.channel && a.accountId) params.set('accountId', a.accountId)
  params.set('market', a.market)
  params.set('locale', a.locale)
  return params
}

/** The page on screen (`rootIds` absent), or a read-back of exactly these families (≤ 200, the read's own bound). */
export function catalogueSheetUrl(a: CatalogueSheetAddress, rootIds?: readonly string[]): string {
  const params = scopeParams(a)
  if (rootIds) {
    params.set('rootIds', rootIds.join(','))
  } else {
    params.set('page', String(a.page))
    params.set('limit', String(a.limit))
    if (a.search) params.set('search', a.search)
    if (a.status) params.set('status', a.status)
    if (a.productTypes?.length) params.set('productTypes', a.productTypes.join(','))
    if (a.brands?.length) params.set('brands', a.brands.join(','))
    // The Shared product's own filters; a channel view takes `listed=` instead (the read refuses the others there).
    if (a.channel) {
      if (a.listed) params.set('listed', a.listed)
      if (a.follows) params.set('priceFollows', a.follows)
    } else {
      if (a.missing) params.set('readiness', 'missing')
      if (a.noBase) params.set('basePrice', 'none')
      if (a.listedOn?.length) params.set('listedOn', a.listedOn.join(','))
    }
    if (a.priceMin != null) params.set('priceMin', String(a.priceMin))
    if (a.priceMax != null) params.set('priceMax', String(a.priceMax))
    if (a.stock?.length) params.set('stock', a.stock.join(','))
  }
  params.set('columns', a.columns.join(','))
  return `${a.base}/api/products/studio/sheet?${params}`
}
