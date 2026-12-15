/**
 * ISR v2 K (tables) — the name, photo and variant words of the products a table shows, in one read. The photo is the
 * product's own face photo, else its family's (a size often has none). Read beside `computeRows`, never inside it: the
 * Excel round trip is made from those rows.
 */
import prisma from '../../db.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../product-read-cache.service.js'
import type { ProductFace } from '../sync-control-product-view.js'
import { PARENT_WORDS_SELECT, VARIANT_WORDS_SELECT, variantWords } from './variant-words.js'

export async function readProductFaces(productIds: Iterable<string | null | undefined>): Promise<Map<string, ProductFace>> {
  const ids = [...new Set([...productIds].filter((id): id is string => !!id))]
  if (!ids.length) return new Map()
  const images = { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY }
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, sku: true, name: true, ...VARIANT_WORDS_SELECT, images, parent: { select: { ...PARENT_WORDS_SELECT, images } } },
  })
  return new Map(products.map((p) => [p.id, {
    id: p.id, sku: p.sku, name: p.name,
    imageUrl: pickFaceImage(p.images) ?? pickFaceImage(p.parent?.images ?? []) ?? null,
    variant: p.parent ? variantWords(p, p.parent) : null,
  }]))
}

/** Each row with its product's `productSku`, `name`, `imageUrl` and `variant` (null when the row has no product). */
export async function withProductFaces<T extends { productId?: string | null }>(rows: readonly T[]) {
  const faces = await readProductFaces(rows.map((r) => r.productId))
  return rows.map((r) => {
    const face = r.productId ? faces.get(r.productId) : undefined
    return { ...r, productSku: face?.sku ?? null, name: face?.name ?? null, imageUrl: face?.imageUrl ?? null, variant: face?.variant ?? null }
  })
}
