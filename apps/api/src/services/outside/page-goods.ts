/** The goods as a buyer's page names them: the product in the buyer's language, its size, how many, one photo. No SKU, no price. */
import type { BuyerLanguage } from './buyer-language.js'
import prisma from '../../db.js'
import { sizeOfVariant } from '../reviews/review-fit.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'

export interface PageGoods { name: string; size: string | null; quantity: number; image: string | null }

export async function goodsOf(lines: ReadonlyArray<{ productId: string | null; quantity: number }>, language: BuyerLanguage): Promise<PageGoods[]> {
  const ids = [...new Set(lines.flatMap((line) => line.productId ?? []))]
  if (!ids.length) return []
  const products = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, parentId: true, categoryAttributes: true, variantAttributes: true, parent: { select: { id: true, name: true } } } })
  const byId = new Map(products.map((product) => [product.id, product]))
  const [photos, translations] = await Promise.all([
    lineProducts(ids),
    prisma.productTranslation.findMany({ where: { language, productId: { in: products.map((product) => product.parent?.id ?? product.id) } }, select: { productId: true, name: true } }),
  ])
  const inLanguage = new Map(translations.map((row) => [row.productId, row.name?.trim() || null]))
  return lines.flatMap((line) => {
    const product = line.productId ? byId.get(line.productId) : undefined
    // A line without a product has only our own number: that says nothing to a buyer.
    if (!product) return []
    const family = product.parent ?? product
    return [{ name: inLanguage.get(family.id) ?? family.name, size: sizeOfVariant(product), quantity: line.quantity, image: productOf(photos, product.id).thumbnailUrl }]
  })
}
