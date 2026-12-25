/**
 * Delete products for good, from the recycle bin only: the ONE place that does it for the bin page and for the nightly
 * job (which is off unless switched on, `jobs/purge-soft-deleted-products.job.ts`).
 *
 * What stays, with its reason, is never skipped in silence:
 *   - a product that is not in the bin (any more);
 *   - a product with a listing that may still sell on a channel: without the product nobody can manage it (the rule of
 *     `POST /api/products/bulk-hard-delete`, read from the same owners: `whereDelistTargets`, `sellingRisk`);
 *   - a main product with sizes that are not going with it: the database deletes the sizes of a deleted main product;
 *   - a product that stands on a transfer between warehouses: the stock history needs the line, and its key refuses the delete.
 * One history row per product is written before the rows go (`AuditLog` has no key to Product).
 */
import { Prisma } from '@prisma/client'
import { sellingRisk } from '@nexus/shared/listing-risk'
import prisma from '../../db.js'
import { hardDeleteOrphanReason } from '../delist-error-codes.js'
import { whereDelistTargets } from '../outbound-enqueue.js'

export interface PurgeKept { id: string; sku: string; reason: string }
export interface ProductPurgePlan {
  goes: Array<{ id: string; sku: string; name: string; deletedAt: Date }>
  stays: PurgeKept[]
}
export interface ProductPurgeResult {
  purged: number
  kept: PurgeKept[]
  dependents: { productImages: number; marketplaceSyncs: number; listings: number; stockLogs: number; fbaShipmentItems: number }
}

type Db = Prisma.TransactionClient | typeof prisma
export const NO_DEPENDENTS: ProductPurgeResult['dependents'] = { productImages: 0, marketplaceSyncs: 0, listings: 0, stockLogs: 0, fbaShipmentItems: 0 }

/**
 * Main products of `ids` with sizes that are not in `ids`, with the sentence that says so. `Product.parentId` cascades: the
 * database would delete those sizes together with their main product, deleted or not.
 */
export async function sizesLeftBehind(ids: readonly string[], db: Db = prisma): Promise<Map<string, string>> {
  const sizes = await db.product.findMany({ where: { parentId: { in: [...ids] }, id: { notIn: [...ids] } }, select: { parentId: true } })
  const left = new Map<string, number>()
  for (const size of sizes) left.set(size.parentId!, (left.get(size.parentId!) ?? 0) + 1)
  return new Map([...left].map(([id, n]) => [id, `${n} ${n === 1 ? 'size of this product is' : 'sizes of this product are'} not going with it. Without the main product they would be deleted too.`]))
}

const MOVED = new Set(['IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED'])
/**
 * Products of `ids` that stand on a transfer between warehouses, with the sentence that says so. `StockTransferLine` refuses the
 * delete of its product: without this look one such product stopped the whole press with an error (2026-12-25).
 */
export async function onStockTransfers(ids: readonly string[], db: Db = prisma): Promise<Map<string, string>> {
  const lines = await db.stockTransferLine.findMany({ where: { productId: { in: [...ids] } }, select: { productId: true, transfer: { select: { number: true, status: true } } } })
  const stay = new Map<string, string>()
  // The reason that nobody can change comes first: out of a draft a person can take the product, out of the history not.
  const rank = (status: string) => (MOVED.has(status) ? 0 : status === 'DRAFT' ? 2 : 1)
  for (const { productId, transfer } of [...lines].sort((a, b) => rank(a.transfer.status) - rank(b.transfer.status))) {
    if (stay.has(productId)) continue
    stay.set(productId, MOVED.has(transfer.status) ? `It was moved between warehouses (${transfer.number}). Your stock history needs it, so it stays under Deleted.`
      : transfer.status === 'DRAFT' ? `It stands on the transfer ${transfer.number}, which is still a draft. Take it out of the transfer first.`
        : `It stands on the transfer ${transfer.number}. Your stock history needs it, so it stays under Deleted.`)
  }
  return stay
}

/** Which of these products may go for good now, and why the others stay. */
export async function planProductPurge(ids: readonly string[], db: Db = prisma): Promise<ProductPurgePlan> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return { goes: [], stays: [] }
  const [rows, sizes, transfers, listings] = await Promise.all([
    db.product.findMany({ where: { id: { in: wanted } }, select: { id: true, sku: true, name: true, deletedAt: true } }),
    sizesLeftBehind(wanted, db),
    onStockTransfers(wanted, db),
    db.channelListing.findMany({
      where: whereDelistTargets(wanted),
      select: { productId: true, channel: true, marketplace: true, region: true, externalListingId: true },
    }),
  ])
  const staying = new Map<string, string>()
  for (const l of listings) {
    if (!l.productId || staying.has(l.productId) || !sellingRisk(l)) continue
    staying.set(l.productId, hardDeleteOrphanReason({ channel: l.channel, marketplace: l.marketplace ?? l.region, externalListingId: l.externalListingId, cause: null }))
  }
  for (const [id, sentence] of [...transfers, ...sizes]) if (!staying.has(id)) staying.set(id, sentence)
  const goes: ProductPurgePlan['goes'] = []
  const stays: PurgeKept[] = []
  for (const row of rows) {
    const reason = row.deletedAt === null ? 'This product is not in the recycle bin any more.' : staying.get(row.id)
    if (reason) stays.push({ id: row.id, sku: row.sku, reason })
    else goes.push({ id: row.id, sku: row.sku, name: row.name, deletedAt: row.deletedAt! })
  }
  // A size that stays keeps its main product: deleting the main product would delete the size with it.
  const parents = await db.product.findMany({ where: { id: { in: stays.map((s) => s.id) }, parentId: { not: null } }, select: { parentId: true } })
  const needed = new Set(parents.map((p) => p.parentId))
  for (let i = goes.length - 1; i >= 0; i--) {
    if (!needed.has(goes[i].id)) continue
    stays.push({ id: goes[i].id, sku: goes[i].sku, reason: 'A size of this product stays, so its main product stays too.' })
    goes.splice(i, 1)
  }
  return { goes, stays }
}

/** Delete them for good; the check runs again inside the transaction. */
export async function purgeProducts(ids: readonly string[], by: { actor: string | null; source: string }): Promise<ProductPurgeResult> {
  return prisma.$transaction(async (tx) => {
    const { goes, stays } = await planProductPurge(ids, tx)
    if (goes.length === 0) return { purged: 0, kept: stays, dependents: { ...NO_DEPENDENTS } }
    await tx.auditLog.createMany({
      data: goes.map((p) => ({
        userId: by.actor, entityType: 'Product', entityId: p.id, action: 'hard-delete',
        before: { sku: p.sku, name: p.name, deletedAt: p.deletedAt.toISOString() }, after: Prisma.DbNull, metadata: { source: by.source },
      })),
    })
    const gone = goes.map((p) => p.id)
    const where = { productId: { in: gone } }
    // The tables that keep a product alive (no cascade on their key), then the product; the rest goes by cascade.
    const dependents = {
      productImages: (await tx.productImage.deleteMany({ where })).count,
      marketplaceSyncs: (await tx.marketplaceSync.deleteMany({ where })).count,
      listings: (await tx.listing.deleteMany({ where })).count,
      stockLogs: (await tx.stockLog.deleteMany({ where })).count,
      fbaShipmentItems: (await tx.fBAShipmentItem.deleteMany({ where })).count,
    }
    await tx.listingWizard.deleteMany({ where })
    const purged = await tx.product.deleteMany({ where: { id: { in: gone } } })
    await tx.productReadCache.deleteMany({ where: { id: { in: gone } } })
    return { purged: purged.count, kept: stays, dependents }
  }, { timeout: 60_000 })
}
