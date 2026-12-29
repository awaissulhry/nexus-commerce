/**
 * ISR v2 K (SK-4a) — the words a Stock row shows after its SKU ("Black · L") and its brand, from the product itself.
 *
 * Variant words: the child's own variation values (`variationBag`, R-23: the one store first, the legacy bag only for an
 * axis the store lacks), in the order of the parent's axes (`variationAxes`), then any other
 * value the child holds. Matched on the canonical axis name (colour = color = Farbe …). Null when the product has none.
 * Brand: the product's own, else its parent's. Read only.
 */
import prisma from '../../db.js'
import { variationBag } from '../pim/shared-variation-values.js'
import { canonicalVariantAxis } from '../pim/variant-attribute-keys.js'

type Stores = { categoryAttributes?: unknown; variantAttributes?: unknown }
type ProductLike = Stores & { brand?: string | null }
type ParentLike = { variationAxes?: string[] | null; brand?: string | null } | null | undefined

export function variantWords(product: Stores, parent?: ParentLike): string | null {
  const values = Object.entries(variationBag(product as Required<Stores>))
    .filter(([, v]) => (typeof v === 'string' && v.trim()) || typeof v === 'number')
  if (!values.length) return null
  const rank = new Map((parent?.variationAxes ?? []).map((axis, i) => [canonicalVariantAxis(axis), i]))
  const ordered = values
    .map(([key, value], i) => ({ value: String(value).trim(), order: rank.get(canonicalVariantAxis(key)) ?? rank.size + i }))
    .sort((a, b) => a.order - b.order)
  return ordered.map((v) => v.value).join(' · ')
}

/** The product without its two raw stores: an answer carries the words, never the bags they come from. */
export function withoutStores<T extends Stores>(product: T): Omit<T, keyof Stores> {
  const rest: Stores = { ...product }
  for (const store of STORES) delete rest[store]
  return rest as Omit<T, keyof Stores>
}
const STORES = ['categoryAttributes', 'variantAttributes'] as const

export function brandOf(product: ProductLike, parent?: ParentLike): string | null {
  const own = product.brand?.trim()
  if (own) return own
  return parent?.brand?.trim() || null
}

/** The Prisma select of the fields above (a product and its parent). */
export const VARIANT_WORDS_SELECT = {
  brand: true,
  categoryAttributes: true,
  variantAttributes: true,
} as const
export const PARENT_WORDS_SELECT = { brand: true, variationAxes: true } as const

/** Product → its brand (its own, else the one of its family), for rows that hold only the id. A product without a brand is not in it. */
export async function brandsOf(productIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)]
  if (!ids.length) return new Map()
  const rows = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, brand: true, parent: { select: { brand: true } } } })
  return new Map(rows.flatMap((r) => { const brand = brandOf(r, r.parent); return brand ? [[r.id, brand] as const] : [] }))
}
