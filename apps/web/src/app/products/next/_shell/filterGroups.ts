import type { BAR_CODE_VALUES, CHANNEL_DIFFERS_VALUES } from '@nexus/shared/products-grid'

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

/** The words of the server's answers (`ProductGridContextFilters`, where each one is explained). */
export const BAR_CODE_OPTS: Array<{ value: (typeof BAR_CODE_VALUES)[number]; label: string }> = [
  { value: 'has', label: 'Has one' }, { value: 'part', label: 'Not every size' }, { value: 'none', label: 'None yet' },
]
/** The rule itself: `countedStock` in `@nexus/shared/products-grid`. */
export const STOCK_HINT = 'Your own free pieces, as the coloured number says it. Low: up to the limit of the product. A product that is only at Amazon counts its pieces there.'
export const BAR_CODE_HINT = 'GTIN, EAN or UPC. A product with sizes has one when every size has one.'
export const CHANNEL_DIFFERS_OPTS: Array<{ value: (typeof CHANNEL_DIFFERS_VALUES)[number]; label: string }> = [
  { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unknown', label: 'Not compared yet' },
]
export const CHANNEL_DIFFERS_HINT = 'Stock, price or texts on a channel are not what Nexus holds, for the product or one of its sizes. As Nexus last compared them.'
