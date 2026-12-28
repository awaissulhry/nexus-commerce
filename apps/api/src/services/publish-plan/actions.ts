/**
 * Publish on a day — two reads that both the planning and the check at the hour make in the same way, so that they can be compared:
 * what a ticked status change reaches, and Shopify's product as Nexus would send it (its review has no list of fields).
 */
import type { StudioPublishScope } from '@nexus/shared/studio-publication'
import { LISTING_ACTION_LABEL } from '@nexus/shared/listing-actions'
import prisma from '../../db.js'
import type { PlanLifecycleGroup } from '../pim/publish-plan.js'
import { markOf } from './seen.js'
import type { SeenAction } from './types.js'

export type ReadAction = (familyId: string, action: string, body: unknown) => Promise<{ reach: string; rows: Array<{ productId: string; sku: string; plan: string; warning?: string | null }> }>
async function defaultRead(familyId: string, action: string, body: unknown) {
  const { planListingAction } = await import('../listings/listing-action.service.js')
  return planListingAction(familyId, action, body)
}

/** Each ticked status change (one place × one action) with the listings it reaches. Nothing is sent and nothing is kept. */
export async function readActions(familyId: string, groups: readonly PlanLifecycleGroup[], labelOf: (group: PlanLifecycleGroup) => string, read: ReadAction = defaultRead): Promise<SeenAction[]> {
  const out: SeenAction[] = []
  for (const group of groups) {
    const { channel, marketplace, accountId, aliasKey } = group.destination
    const plan = await read(familyId, group.action, { scope: group.destination, productIds: group.productIds })
    const sends = plan.rows.filter(row => row.plan === 'send')
    out.push({ key: [channel, marketplace, accountId, aliasKey, group.action].join('|'), label: `${labelOf(group)}, ${LISTING_ACTION_LABEL[group.action]}`, action: group.action, reach: String(plan.reach),
      sends: sends.map(row => row.productId).sort(), warnings: [...new Set(sends.flatMap(row => row.warning ? [`${row.sku}: ${row.warning}`] : []))].sort() })
  }
  return out
}

/** Keys of a Shopify listing that say what Shopify holds or when it was sent: they are not the person's product. */
const SHOPIFY_STATE = new Set(['_nexusContentPublish'])
/** A mark of the product as Nexus would send it to Shopify, without the stock number. The product is read from Nexus; only the store's list of languages may come from Shopify. */
export async function shopifyMark(productId: string, scope: StudioPublishScope): Promise<string> {
  const { previewContentSync } = await import('../shopify/content-sync.service.js')
  const content = await previewContentSync(productId, { accountId: scope.accountId, listingId: scope.listingId, market: scope.marketplace }, false)
  const [products, listings] = await Promise.all([
    prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: content.productId }, { parentId: content.productId }] }, orderBy: { id: 'asc' },
      select: { id: true, sku: true, name: true, description: true, brand: true, productType: true, categoryAttributes: true, variantAttributes: true } }),
    prisma.channelListing.findMany({ where: { product: { OR: [{ id: content.productId }, { parentId: content.productId }] }, channel: 'SHOPIFY', marketplace: scope.marketplace, channelConnectionId: scope.accountId },
      orderBy: { id: 'asc' }, select: { productId: true, aliasKey: true, title: true, description: true, sellingTarget: true, platformAttributes: true } }),
  ])
  return markOf([content.name, content.draft, content.variants.map(({ stock: _stock, ...variant }) => variant), products,
    listings.map(({ platformAttributes, ...listing }) => [listing, Object.fromEntries(Object.entries((platformAttributes ?? {}) as Record<string, unknown>).filter(([key]) => !SHOPIFY_STATE.has(key)))])])
}
