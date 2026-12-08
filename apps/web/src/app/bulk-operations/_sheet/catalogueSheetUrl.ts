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
 */

/**
 * The Shared product columns of the plan (§4), in board order: Title, Status, Base price, Min price, Max price, Cost,
 * Stock (own warehouses, read only), FBA (locked), Brand. Readiness is the row's own progress (not a read column). Cost
 * comes only with the right to see it: the read leaves it out otherwise and names it in `meta.withheldColumns`.
 */
export const SHARED_COLUMN_KEYS = ['name', 'status', 'basePrice', 'minPrice', 'maxPrice', 'costPrice', 'stock_own', 'stock_fba', 'brand'] as const

export interface CatalogueSheetAddress {
  /** The API's base address (`getBackendUrl()`). */
  base: string
  market: string
  locale: string
  page: number
  /** Families per page (1–100). */
  limit: number
  search?: string
  status?: string | null
  productTypes?: readonly string[]
  brands?: readonly string[]
  columns: readonly string[]
}

function scopeParams(a: CatalogueSheetAddress): URLSearchParams {
  const params = new URLSearchParams()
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
  }
  params.set('columns', a.columns.join(','))
  return `${a.base}/api/products/studio/sheet?${params}`
}
