/**
 * Moving products to Deleted (the bin): the one way a person's "delete" of a product runs, whatever page it is pressed on.
 *
 * Nothing is taken off a channel and nothing is lost: a listing that is live stays live (the question names the number,
 * `selling-now.service.ts`) and `deleted-products.service.ts` brings everything back. Deleting for good is a second,
 * separate act on a product that is in the bin already (`POST /api/products/bulk-hard-delete`).
 */
import prisma from '../../db.js'
import { productReadCacheService } from '../product-read-cache.service.js'

/** Products named in one request, and one transaction's worth of them once their sizes are added. */
export const DELETE_MAX = 200
export const DELETE_FAMILY_MAX = 1000

export class DeleteProductsError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = 'DeleteProductsError' }
}
export interface DeleteProductsResult {
  /** Products that are in the bin now and were not before, the sizes that went along included. */
  changed: number
  /** Rows that were in the bin already. */
  skipped: number
  /** The products to name in `POST /api/products/bulk-restore` for the way back. */
  moved: string[]
  /** Named products that stayed because they are not a draft (`onlyDrafts`), or do not exist. */
  notDrafts: number
}

/**
 * `withSizes`: a main product takes its sizes along. Without it they would stay alive but in no list (the lists show main
 * products only). `onlyDrafts`: a named product with another status than Draft stays where it is.
 */
export async function moveProductsToDeleted(productIds: readonly string[], options: { withSizes: boolean; actor: string | null; onlyDrafts?: boolean }): Promise<DeleteProductsResult> {
  const asked = [...new Set(productIds)]
  if (asked.length === 0) throw new DeleteProductsError('productIds[] required')
  if (asked.length > DELETE_MAX) throw new DeleteProductsError(`max ${DELETE_MAX} selected products per call`)
  const named = options.onlyDrafts
    ? (await prisma.product.findMany({ where: { id: { in: asked }, status: 'DRAFT' }, select: { id: true } })).map((p) => p.id)
    : asked
  const notDrafts = asked.length - named.length
  if (named.length === 0) return { changed: 0, skipped: 0, moved: [], notDrafts }
  const sizes = options.withSizes ? await prisma.product.findMany({ where: { parentId: { in: named }, deletedAt: null }, select: { id: true } }) : []
  const ids = [...new Set([...named, ...sizes.map((s) => s.id)])]
  if (ids.length > DELETE_FAMILY_MAX) throw new DeleteProductsError(`that selection expands to ${ids.length} products — work in smaller batches`)

  const now = new Date()
  return prisma.$transaction(async (tx) => {
    // What really goes: a row that is in the bin already keeps its own date and gets no second history row.
    const rows = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, deletedAt: true } })
    const goes = rows.filter((r) => r.deletedAt === null)
    if (goes.length === 0) {
      await productReadCacheService.refreshInTransaction(tx, ids)
      return { changed: 0, skipped: rows.length, moved: [], notDrafts }
    }
    const updated = await tx.product.updateMany({ where: { id: { in: goes.map((r) => r.id) } }, data: { deletedAt: now } })
    // One history row per product: the Deleted list says who deleted it and when.
    await tx.auditLog.createMany({
      data: goes.map((r) => ({
        userId: options.actor, entityType: 'Product', entityId: r.id, action: 'soft-delete',
        before: { deletedAt: null }, after: { deletedAt: now.toISOString() }, metadata: { sku: r.sku, source: 'products-bulk' },
      })),
    })
    // Commit the bin state and its grid projection together. Parallel per-row refreshes conflicted and left deleted rows
    // visible while the live count had already shrunk.
    await productReadCacheService.refreshInTransaction(tx, ids)
    const wentNow = new Set(goes.map((r) => r.id))
    return { changed: updated.count, skipped: rows.length - updated.count, moved: named.filter((id) => wentNow.has(id)), notDrafts }
  }, { timeout: 30_000 })
}
