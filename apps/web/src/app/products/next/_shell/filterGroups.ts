import type { BarFilter, FilterGroup } from '@/app/_shared/filter-bar'

type ProductFilterGroup = 'sells' | 'product' | 'stock'

/** The three groups of the Products page's filters, in their order. The filters themselves are in `ProductsNextClient` (`barFilters`). */
export const PRODUCT_FILTER_GROUPS: readonly FilterGroup<ProductFilterGroup>[] = [
  { id: 'sells', label: 'Where it sells' },
  { id: 'product', label: 'Product' },
  { id: 'stock', label: 'Stock and money' },
]

/** One filter of the page: a design-system filter dimension and the group it stands in. */
export type ProductFilter = BarFilter<ProductFilterGroup>
