/**
 * ISR v2 SK-2d — the History rows of a sync-control Excel import name the SAME scope as the page's actions (bug 7,
 * boards S18, S18b): a listing row → one LISTING row per channel listing it wrote (scopeId = ChannelListing.id); a
 * shared-variant row → one MEMBERSHIP row per membership (scopeId = SharedListingMembership.id). History then joins
 * Excel and actions per listing. Before, every Excel row used `product:channel:market` and never joined.
 *
 * When nothing can be named (the listing is gone, or every listing was left to Amazon), the old key is kept, so the
 * change is still in History.
 */
import prisma from '../../db.js'

export interface ExcelAuditChange {
  lane: string
  productId?: string | null
  channel?: string
  marketplace?: string
  itemId?: string | null
  sku?: string | null
}

export type ExcelAuditScope = { scopeType: 'LISTING' | 'MEMBERSHIP'; scopeId: string }

export async function excelAuditScopes(change: ExcelAuditChange, listingIds: () => Promise<string[]>): Promise<ExcelAuditScope[]> {
  const shared = change.lane === 'SHARED'
  const ids = shared
    ? change.itemId
      ? (await prisma.sharedListingMembership.findMany({
          where: { itemId: change.itemId, marketplace: change.marketplace, ...(change.sku ? { sku: change.sku } : {}) },
          select: { id: true },
        })).map((m) => m.id)
      : []
    : await listingIds()
  const scopeType = shared ? 'MEMBERSHIP' : 'LISTING'
  if (ids.length === 0) return [{ scopeType, scopeId: `${change.productId}:${change.channel}:${change.marketplace}` }]
  return ids.map((scopeId) => ({ scopeType, scopeId }))
}
