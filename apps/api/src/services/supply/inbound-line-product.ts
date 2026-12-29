/**
 * What an Inbound product line shows next to its SKU: the product's title, its variant ("Black · M") and one photo.
 *
 * InboundShipmentItem.productId has no Prisma relation to Product, so the join is done here, in at most two queries for
 * any number of lines: the products, then the photos of the products and of their parents. A variant with no photo of its
 * own shows its parent's photo. The photo rule is the catalog's: primary first, then sort order; images only.
 * An unknown product gives nulls, and the screen shows the SKU alone.
 *
 * A size keeps the name it was made with; a new title goes to its family. A page that shows the variant beside the title asks for
 * the family's name (`familyLineProducts`), so that one product has one name on it as in Orders and Insights (25 December 2026).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { variationBag } from '../pim/shared-variation-values.js'

export interface LineProduct {
  title: string | null
  variant: string | null
  thumbnailUrl: string | null
}

export const NO_LINE_PRODUCT: LineProduct = { title: null, variant: null, thumbnailUrl: null }

// JSONB does not keep key order, so the label uses a fixed one: colour, then size, then every other key A–Z.
const AXIS_RANK: Record<string, number> = { color: 0, colour: 0, colore: 0, size: 1, taglia: 1 }

/** {"Size":"M","Color":"Black"} → "Black · M". Anything else → null. */
export function variantLabel(attributes: unknown): string | null {
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) return null
  const rank = (key: string) => AXIS_RANK[key.toLowerCase()] ?? 2
  const parts = Object.entries(attributes as Record<string, unknown>)
    .filter(([, v]) => (typeof v === 'string' && v.trim()) || typeof v === 'number')
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([, v]) => String(v).trim())
  return parts.length > 0 ? parts.join(' · ') : null
}

/** The same, with the name of the family for each size. No query more. */
export const familyLineProducts = (productIds: Array<string | null | undefined>): Promise<Map<string, LineProduct>> => lineProducts(productIds, prisma, true)

/** Map productId → what its line shows. Ids that are null, repeated or unknown are fine. `db` = a transaction or the
 *  client (default). */
export async function lineProducts(
  productIds: Array<string | null | undefined>,
  db: Prisma.TransactionClient | typeof prisma = prisma,
  familyName = false,
): Promise<Map<string, LineProduct>> {
  const ids = Array.from(new Set(productIds.filter((x): x is string => !!x)))
  const out = new Map<string, LineProduct>()
  if (ids.length === 0) return out

  const found = await db.product.findMany({
    where: familyName ? { OR: [{ id: { in: ids } }, { children: { some: { id: { in: ids } } } }] } : { id: { in: ids } },
    select: { id: true, name: true, parentId: true, categoryAttributes: true, variantAttributes: true },
  })
  const products = familyName ? found.filter((p) => ids.includes(p.id)) : found
  const nameOf = new Map(found.map((p) => [p.id, p.name]))
  const photoOwners = Array.from(new Set(products.flatMap((p) => (p.parentId ? [p.id, p.parentId] : [p.id]))))
  const images = await db.productImage.findMany({
    where: { productId: { in: photoOwners }, mediaType: 'IMAGE' },
    select: { productId: true, url: true },
    orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
  })
  const firstPhoto = new Map<string, string>()
  for (const image of images) if (!firstPhoto.has(image.productId)) firstPhoto.set(image.productId, image.url)

  for (const p of products) {
    out.set(p.id, {
      title: (familyName && p.parentId ? nameOf.get(p.parentId) : null) ?? p.name ?? null,
      variant: variantLabel(variationBag(p)),
      thumbnailUrl: firstPhoto.get(p.id) ?? (p.parentId ? firstPhoto.get(p.parentId) : undefined) ?? null,
    })
  }
  return out
}

/** The line's product, or nulls. */
export function productOf(map: Map<string, LineProduct>, productId: string | null | undefined): LineProduct {
  return (productId && map.get(productId)) || NO_LINE_PRODUCT
}
