/**
 * The deleted products: the list a person brings them back from, and the bringing back.
 *
 * A row is one product as it was deleted: a main product carries the sizes that were deleted with it. A size that was
 * deleted alone is a row of its own. A product stays here until somebody deletes it for good; nothing goes by itself.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { sellingRisk } from '@nexus/shared/listing-risk'
import { productReadCacheService } from '../product-read-cache.service.js'

/**
 * One delete gives a main product and the sizes it takes along ONE time, to the millisecond (all four places that delete, now and
 * in the past). So a size with another time was deleted by itself: it stays deleted when its main product comes back, and the list
 * shows it as a row of its own. (2026-12-25: "within a minute" also brought back a size that a person had deleted on purpose a
 * moment before its family.)
 */
const together = (main: { deletedAt: Date | null }, size: { deletedAt: Date | null }) => size.deletedAt?.getTime() === main.deletedAt?.getTime()
/** A product joined with another one is emptied, not deleted: its SKU says so (`identity/tombstone-sku.ts`). */
const MERGED_MARK = '~merged-'
export const DELETED_PAGE_MAX = 100
export const RESTORE_MAX = 200
/** One transaction's worth of products once the sizes are added (as the delete's own ceiling). */
const RESTORE_FAMILY_MAX = 1000

export interface DeletedProductRow {
  id: string
  sku: string
  name: string
  imageUrl: string | null
  /** The main product of a size that was deleted alone. */
  of: { id: string; sku: string; name: string } | null
  deletedAt: string
  /** Who deleted it. `null` = Nexus does not know. `via` = claude when Claude did it for that person. */
  deletedBy: { id: string; name: string; via: 'claude' | null } | null
  /** What comes back with it. `sizesDeletedEarlier` stay deleted: they are rows of their own after the restore. */
  comesBackWith: { sizes: number; photos: number; sizesDeletedEarlier: number }
  usedIn: { orders: number; listings: number; liveListings: number }
}
export interface DeletedProductsPage { rows: DeletedProductRow[]; total: number; page: number; pageSize: number }

/** A row of the list: a deleted product whose main product, if it has one, is not deleted too. Merged leftovers never. */
const LISTED = {
  deletedAt: { not: null }, NOT: { sku: { contains: MERGED_MARK } },
  OR: [{ parentId: null }, { parent: { deletedAt: null } }],
} satisfies Prisma.ProductWhereInput

export async function listDeletedProducts(input: { q?: string; page?: number; pageSize?: number } = {}): Promise<DeletedProductsPage> {
  const pageSize = Math.min(DELETED_PAGE_MAX, Math.max(1, Math.trunc(input.pageSize ?? 50) || 50))
  const page = Math.max(1, Math.trunc(input.page ?? 1) || 1)
  const q = input.q?.trim()
  const match = q ? { contains: q, mode: 'insensitive' as const } : null
  const where: Prisma.ProductWhereInput = match
    ? { AND: [LISTED, { OR: [{ sku: match }, { name: match }, { children: { some: { deletedAt: { not: null }, OR: [{ sku: match }, { name: match }] } } }] }] }
    : LISTED
  const [roots, total] = await Promise.all([
    prisma.product.findMany({
      where, orderBy: [{ deletedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize,
      select: {
        id: true, sku: true, name: true, deletedAt: true, parent: { select: { id: true, sku: true, name: true } },
        children: { where: { deletedAt: { not: null } }, select: { id: true, deletedAt: true } },
      },
    }),
    prisma.product.count({ where }),
  ])
  if (roots.length === 0) return { rows: [], total, page, pageSize }

  const members = new Map(roots.map((r) => [r.id, [r.id, ...r.children.filter((c) => together(r, c)).map((c) => c.id)]]))
  const rootOf = new Map([...members].flatMap(([root, ids]) => ids.map((id) => [id, root] as const)))
  const ids = [...rootOf.keys()]

  const [images, orderRows, listings, logs] = await Promise.all([
    prisma.productImage.findMany({ where: { productId: { in: ids }, mediaType: 'IMAGE' }, select: { productId: true, url: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
    prisma.orderItem.findMany({ where: { productId: { in: ids } }, select: { productId: true, orderId: true }, distinct: ['productId', 'orderId'] }),
    prisma.channelListing.findMany({ where: { productId: { in: ids } }, select: { productId: true, channel: true, marketplace: true, listingStatus: true, externalListingId: true, isPublished: true } }),
    prisma.auditLog.findMany({ where: { entityType: 'Product', action: 'soft-delete', entityId: { in: roots.map((r) => r.id) } }, select: { entityId: true, userId: true, metadata: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
  ])
  const photos = new Map<string, Set<string>>()
  const thumb = new Map<string, string>()
  for (const image of images) {
    const root = rootOf.get(image.productId)!
    photos.set(root, (photos.get(root) ?? new Set()).add(image.url))
    // The main product's own first photo wins; else the first photo of a size.
    if (image.productId === root ? !images.some((i) => i.productId === root && i.url === thumb.get(root)) : !thumb.has(root)) thumb.set(root, image.url)
  }
  const orders = new Map<string, Set<string>>()
  for (const line of orderRows) if (line.productId) { const root = rootOf.get(line.productId)!; orders.set(root, (orders.get(root) ?? new Set()).add(line.orderId)) }
  const used = new Map<string, { all: number; live: number }>()
  for (const l of listings) {
    const root = rootOf.get(l.productId)!
    const now = used.get(root) ?? { all: 0, live: 0 }
    used.set(root, { all: now.all + 1, live: now.live + (l.listingStatus === 'ACTIVE' && sellingRisk(l) ? 1 : 0) })
  }
  const newest = new Map<string, (typeof logs)[number]>()
  for (const log of logs) if (!newest.has(log.entityId)) newest.set(log.entityId, log)
  const userIds = [...new Set([...newest.values()].map((l) => l.userId).filter((id): id is string => !!id))]
  const people = new Map(userIds.length ? (await prisma.userProfile.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName.trim()]) : [])

  return {
    total, page, pageSize,
    rows: roots.map((r): DeletedProductRow => {
      const log = newest.get(r.id)
      const name = log?.userId ? people.get(log.userId) : undefined
      const sizes = members.get(r.id)!.length - 1
      return {
        id: r.id, sku: r.sku, name: r.name, imageUrl: thumb.get(r.id) ?? null, of: r.parent,
        deletedAt: r.deletedAt!.toISOString(),
        // Only a name a person can read: an unknown id is "not known", never shown as a code.
        deletedBy: log?.userId && name ? { id: log.userId, name, via: (log.metadata as { source?: string } | null)?.source === 'claude' ? 'claude' : null } : null,
        comesBackWith: { sizes, photos: photos.get(r.id)?.size ?? 0, sizesDeletedEarlier: r.children.length - sizes },
        usedIn: { orders: orders.get(r.id)?.size ?? 0, listings: used.get(r.id)?.all ?? 0, liveListings: used.get(r.id)?.live ?? 0 },
      }
    }),
  }
}

export class RestoreError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'RestoreError' }
}
export interface RestoreResult {
  /** Products that are back, the sizes and main products that came with them included. */
  changed: number
  /** Named products that were not deleted (any more), or do not exist. */
  skipped: number
  restored: string[]
  /** Sizes that came back with their main product, and main products that came back with a size. */
  withSizes: number
  withMainProducts: number
  /** Named products that cannot come back, and why. */
  refused: Array<{ id: string; sku: string; reason: string }>
}

/**
 * Bring deleted products back as they were. A size never comes back without its main product: alone it would be in no
 * list. `withSizes`: a main product brings back the sizes that were deleted together with it (never one deleted before).
 */
export async function restoreProducts(productIds: readonly string[], options: { withSizes?: boolean; actor: string | null }): Promise<RestoreResult> {
  const named = [...new Set(productIds)]
  if (named.length === 0) throw new RestoreError('Name the products to bring back.', 400)
  if (named.length > RESTORE_MAX) throw new RestoreError(`At most ${RESTORE_MAX} products at a time (got ${named.length}).`, 400)
  return prisma.$transaction(async (tx) => {
    const select = { id: true, sku: true, parentId: true, deletedAt: true } as const
    const rows = await tx.product.findMany({ where: { id: { in: named } }, select })
    const inBin = rows.filter((r) => r.deletedAt !== null)
    const refused = inBin.filter((r) => r.sku.includes(MERGED_MARK)).map((r) => ({ id: r.id, sku: r.sku, reason: 'This one was joined with another product. Its stock and its listings are there now.' }))
    const back = new Map(inBin.filter((r) => !r.sku.includes(MERGED_MARK)).map((r) => [r.id, r]))
    const chosen = new Set(back.keys())

    if (options.withSizes && back.size > 0) {
      const sizes = await tx.product.findMany({ where: { parentId: { in: [...back.keys()] }, deletedAt: { not: null } }, select })
      for (const size of sizes) {
        if (together(back.get(size.parentId!)!, size)) back.set(size.id, size)
      }
    }
    const missing = [...new Set([...back.values()].map((r) => r.parentId).filter((id): id is string => !!id && !back.has(id)))]
    const mains = missing.length ? await tx.product.findMany({ where: { id: { in: missing }, deletedAt: { not: null } }, select }) : []
    for (const main of mains) back.set(main.id, main)

    const restored = [...back.values()]
    if (restored.length > RESTORE_FAMILY_MAX) throw new RestoreError(`That is ${restored.length} products with their sizes. Bring back fewer at a time.`, 400)
    if (restored.length > 0) {
      await tx.auditLog.createMany({
        data: restored.map((r) => ({
          userId: options.actor, entityType: 'Product', entityId: r.id, action: 'restore',
          before: { deletedAt: r.deletedAt!.toISOString() }, after: { deletedAt: null }, metadata: { sku: r.sku, source: 'products-bulk' },
        })),
      })
      await tx.product.updateMany({ where: { id: { in: restored.map((r) => r.id) }, deletedAt: { not: null } }, data: { deletedAt: null } })
    }
    // The bin state and the lists' projection commit together (as the delete does); a stale projection is repaired too.
    await productReadCacheService.refreshInTransaction(tx, [...new Set([...named, ...restored.map((r) => r.id)])])
    const mainIds = new Set(mains.map((m) => m.id))
    return {
      changed: restored.length,
      skipped: named.length - chosen.size - refused.length,
      restored: restored.map((r) => r.id),
      withSizes: restored.filter((r) => !chosen.has(r.id) && !mainIds.has(r.id)).length,
      withMainProducts: mainIds.size,
      refused,
    }
  }, { timeout: 30_000 })
}
