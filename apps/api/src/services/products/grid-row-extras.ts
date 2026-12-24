/**
 * The products grid's own additions to the list (`POST /api/products/grid`), beside the one list every caller shares:
 *
 *   gridNumbers  the numbers on the page's chips. They count what the OTHER filters select, never the chip that is pressed:
 *                a pressed "Out of stock" used to turn "Total 37" into "Total 7". With them the three things a product may
 *                lack (photos, a description, a brand), each counted in the same scope its filter reads.
 *   withGridExtras  a size's own words on its row ("Nero · M": the names of a family's sizes start the same and were cut to
 *                the same letters), and on a main product the size that the search found.
 */
import type { ProductsGridRequest, ProductsListStats } from '@nexus/shared/products-grid'
import prisma from '../../db.js'
import { PARENT_WORDS_SELECT, VARIANT_WORDS_SELECT, variantWords } from '../stock/variant-words.js'
import { gridRequestToListQuery, type GridLookups } from './products-grid.contract.js'
import { countProductStats, resolveProductsScope } from './list-products.service.js'
import { sizeSearch } from './size-search.js'

type Stats = ProductsListStats
export interface GridRowLike { id: string; parentId: string | null }
export interface FoundSize { id: string; sku: string; more: number }

/** The first block of the page itself, not a family that opens and not a level inside a grouping. */
const isTop = (body: ProductsGridRequest | undefined) => !(body?.request?.groupKeys ?? []).length

/** The chips' numbers, or null when this request is not the page's own first read (the page keeps what it has). */
export async function gridNumbers(body: ProductsGridRequest, lookups: GridLookups, own: Stats | null): Promise<Stats> {
  const tile = body?.context?.tile ?? null
  const { query } = tile ? gridRequestToListQuery({ ...body, context: { ...body.context, tile: null } }, lookups) : gridRequestToListQuery(body, lookups)
  if (!isTop(body)) return own ?? countProductStats(query)
  const stats = own && !tile ? own : await countProductStats(query)
  if ((body.request?.startRow ?? 0) > 0) return stats
  const { where } = await resolveProductsScope(query)
  const [photos, description, brand] = await Promise.all([
    prisma.product.count({ where: { AND: [where, { images: { none: { mediaType: 'IMAGE' } } }] } }),
    prisma.product.count({ where: { AND: [where, { OR: [{ description: null }, { description: '' }] }] } }),
    prisma.product.count({ where: { AND: [where, { OR: [{ brand: null }, { brand: '' }] }] } }),
  ])
  return { ...stats, missing: { photos, description, brand } }
}

/** Adds `variant` to the rows of sizes and `foundSize` to the main products a search found through one of their sizes. */
export async function withGridExtras<T extends GridRowLike>(rows: T[], search: string | undefined): Promise<Array<T & { variant?: string | null; foundSize?: FoundSize | null }>> {
  const sizes = rows.filter(r => r.parentId).map(r => r.id)
  const mains = search ? rows.filter(r => !r.parentId).map(r => r.id) : []
  const [stores, found] = await Promise.all([
    sizes.length ? prisma.product.findMany({ where: { id: { in: sizes } }, select: { id: true, ...VARIANT_WORDS_SELECT, parent: { select: PARENT_WORDS_SELECT } } }) : [],
    mains.length ? prisma.product.findMany({ where: { parentId: { in: mains }, ...sizeSearch(search!) }, select: { id: true, sku: true, parentId: true }, orderBy: { sku: 'asc' } }) : [],
  ])
  const words = new Map(stores.map(p => [p.id, variantWords(p, p.parent)] as const))
  const byMain = new Map<string, FoundSize>()
  for (const size of found) {
    const first = byMain.get(size.parentId!)
    if (first) first.more += 1
    else byMain.set(size.parentId!, { id: size.id, sku: size.sku, more: 0 })
  }
  const text = search?.toLowerCase()
  return rows.map(row => {
    if (row.parentId) return { ...row, variant: words.get(row.id) ?? null }
    // Only when the main product itself does not carry the words: "giacca" finds every size too, and that says nothing.
    const itself = row as unknown as { sku?: string; name?: string; brand?: string | null }
    const own = !!text && [itself.sku, itself.name, itself.brand].some(v => v?.toLowerCase().includes(text))
    return search && !own ? { ...row, foundSize: byMain.get(row.id) ?? null } : row
  })
}
