/**
 * Copies of products: drafts without stock, with "(copy)" behind the name. The ONE place that makes them
 * (`POST /api/products/bulk-duplicate`: the products page and "Not finished").
 *
 * What is ticked says WHAT is copied, never how often (2026-12-25: a family ticked together with its sizes put each size
 * into the copy and a second time into the old family, which then had size S twice):
 *   - a main product: a new family; `withSizes` takes all of its sizes along;
 *   - a size whose main product is ticked too: it goes into that new family, and only there;
 *   - a size alone: a copy WITHOUT a family. In its own family the same size would stand twice.
 * All of them or none: one transaction.
 */
import { Prisma, type Product } from '@prisma/client'
import prisma from '../../db.js'
import { variationBag, variationValueRefusal } from '../pim/shared-variation-values.js'

/** The limit of the other actions for many products (`bulk-soft-delete`, `bulk-restore`). */
export const DUPLICATE_MAX = 200
export class DuplicateProductsError extends Error {}
export interface ProductCopies {
  products: Array<{ id: string; sku: string }>
  /** How many copies are sizes that stand without a family now. */
  withoutFamily: number
}

const stamp = () => `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`

/**
 * A size's own values go into the ONE store (`categoryAttributes.variations`), also when the source still has some of them in
 * the retired bag only: the copy never carries that bag.
 */
function copiedAttributes(src: Product): Prisma.InputJsonValue | undefined {
  const values = Object.entries(variationBag(src)).filter(([axis, value]) => variationValueRefusal(axis, value) === null)
  return (values.length ? { ...(src.categoryAttributes as object | null), variations: Object.fromEntries(values) } : src.categoryAttributes ?? undefined) as Prisma.InputJsonValue | undefined
}

const copyOf = (src: Product, parentId: string | null): Prisma.ProductUncheckedCreateInput => ({
  sku: `${src.sku}-COPY-${stamp()}`,
  name: `${src.name} (copy)`,
  basePrice: src.basePrice,
  totalStock: 0,
  status: 'DRAFT',
  brand: src.brand,
  productType: src.productType,
  fulfillmentMethod: src.fulfillmentMethod,
  description: src.description,
  bulletPoints: src.bulletPoints,
  keywords: src.keywords,
  categoryAttributes: copiedAttributes(src),
  isParent: src.isParent,
  parentId,
  // What makes the copy of a family a family: its axes, each size's own values, its product family. Without them the copy had
  // sizes that nobody could tell apart (2026-12-24).
  variationTheme: src.variationTheme,
  variationAxes: src.variationAxes,
  variationAxisCodes: src.variationAxisCodes,
  variationValueOrder: (src.variationValueOrder as Prisma.InputJsonValue | null) ?? undefined,
  familyId: src.familyId,
})

export async function duplicateProducts(ids: readonly string[], withSizes: boolean): Promise<ProductCopies> {
  const named = await prisma.product.findMany({ where: { id: { in: [...new Set(ids)] } } })
  const place = new Map(ids.map((id, i) => [id, i]))
  named.sort((a, b) => place.get(a.id)! - place.get(b.id)!)
  const mains = named.filter((p) => p.parentId === null), mainIds = new Set(mains.map((p) => p.id))
  const alone = named.filter((p) => p.parentId !== null && !mainIds.has(p.parentId))
  const sizes = withSizes
    ? await prisma.product.findMany({ where: { parentId: { in: [...mainIds] }, deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    : named.filter((p) => p.parentId !== null && mainIds.has(p.parentId))
  const total = mains.length + alone.length + sizes.length
  if (total > DUPLICATE_MAX) throw new DuplicateProductsError(`That is ${total} products with all sizes. Nexus copies up to ${DUPLICATE_MAX} at once: take fewer.`)

  const products = await prisma.$transaction(async (tx) => {
    const made: ProductCopies['products'] = [], newMain = new Map<string, string>()
    const make = async (src: Product, parentId: string | null) => {
      const row = await tx.product.create({ data: copyOf(src, parentId), select: { id: true, sku: true } })
      made.push(row)
      return row.id
    }
    // Main products first: the copy of a size needs the id of its new main product.
    for (const src of mains) newMain.set(src.id, await make(src, null))
    for (const src of alone) await make(src, null)
    for (const src of sizes) await make(src, newMain.get(src.parentId!)!)
    return made
  }, { timeout: 60_000 })
  return { products, withoutFamily: alone.length }
}
