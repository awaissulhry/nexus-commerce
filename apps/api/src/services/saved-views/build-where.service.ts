/**
 * H.8 — a saved view of the products (its `filters` JSON) as the filters of the products grid.
 *
 * 🔴 There is ONE builder of product filters, `resolveProductsScope` (`products/list-products.service.ts`): this file only
 * translates the words of a saved view into its query. Until 25 December 2026 it had filters of its own, and an alert counted
 * something else than the grid showed: deleted products too, the stock of the main product without its sizes, "low" as 1 to 5 for
 * all, the stored fulfilment, tags by their id although people save their names.
 *
 * Filter JSON shapes we accept (saved over time):
 *   canonical (parseFilters)  — { search, status, channel, marketplace, productTypes, brands, fulfillment, tags, stockLevel, hasPhotos }
 *   legacy CSV-list keys      — { statuses, channels, marketplaces, productTypes, brands, ... }
 */

import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import type { ProductListQuery } from '../products/list-products.service.js'

export interface SavedViewFiltersInput {
  search?: string
  // canonical singular keys
  status?: string[] | string
  channel?: string[] | string
  marketplace?: string[] | string
  // legacy plural keys
  statuses?: string[] | string
  channels?: string[] | string
  marketplaces?: string[] | string
  // shared
  productTypes?: string[] | string
  brands?: string[] | string
  tags?: string[] | string
  fulfillment?: string[] | string
  stockLevel?: string
  hasPhotos?: string | boolean
}

function asArray(v: unknown): string[] {
  if (v == null) return []
  if (Array.isArray(v)) {
    return v
      .filter((x): x is string => typeof x === 'string')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  if (typeof v === 'string') {
    return v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

const upper = (a: string[]) => a.map((s) => s.toUpperCase())

/** The channels a market code is looked for on: a view holds the code alone ("IT"), the grid asks for channel and market. */
const CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']

/** The query of the products grid that a saved view stands for. */
export async function savedViewQuery(filters: SavedViewFiltersInput | null | undefined): Promise<ProductListQuery> {
  const f = filters ?? {}
  // The grid reads the live tables and finds a main product through its sizes; so does a view of it.
  const q: ProductListQuery = { includeSales: '1' }
  const search = (f.search ?? '').trim()
  if (search) { q.search = search; q.searchSizes = '1' }
  const list = (key: 'status' | 'listedChannels' | 'fulfillment' | 'markets' | 'tags', values: readonly string[]) => { if (values.length) q[key] = values.join(',') }
  list('status', upper(asArray(f.status ?? f.statuses)))
  const channels = upper(asArray(f.channel ?? f.channels))
  list('listedChannels', channels)
  list('markets', upper(asArray(f.marketplace ?? f.marketplaces)).flatMap((market) => (channels.length ? channels : CHANNELS).map((channel) => `${channel}:${market}`)))
  list('fulfillment', upper(asArray(f.fulfillment)))
  // Names can hold a comma: they travel as a list.
  const productTypes = asArray(f.productTypes), brands = asArray(f.brands)
  if (productTypes.length) q.productTypes = productTypes
  if (brands.length) q.brands = brands
  const tags = asArray(f.tags)
  if (tags.length) {
    const found = await prisma.tag.findMany({ where: { OR: [{ id: { in: tags } }, { name: { in: tags } }] }, select: { id: true } })
    // A tag that is gone finds nothing; without it the filter would be off and the view would show everything.
    list('tags', found.length ? found.map((tag) => tag.id) : ['no-such-tag'])
  }
  const hasPhotos = String(f.hasPhotos ?? '')
  if (hasPhotos === 'true' || hasPhotos === 'false') q.hasPhotos = hasPhotos
  const stockLevel = (f.stockLevel ?? '').toLowerCase()
  if (stockLevel === 'in' || stockLevel === 'low' || stockLevel === 'out') q.stockLevels = stockLevel
  return q
}

/** The same products that the grid would show for this view, as a filter for Prisma. */
export async function buildProductWhereFromSavedView(filters: SavedViewFiltersInput | null | undefined): Promise<Prisma.ProductWhereInput> {
  // Asked for at call time: the list service reaches most of the app, and Claude's tools load this file at start.
  const { resolveProductsScope } = await import('../products/list-products.service.js')
  return (await resolveProductsScope(await savedViewQuery(filters))).where as Prisma.ProductWhereInput
}
