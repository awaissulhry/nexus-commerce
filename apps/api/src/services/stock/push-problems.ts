/**
 * Pushes that did not arrive — ONE rule for the badge "Push failures", the Overview's chip and the Push health list
 * (GET /api/inventory-sync/control-tower). Before 2026-12-24 the badge counted queue rows and the list showed ACTIVE
 * listings only: a listing the channel marks as in error, the very one whose push fails, was counted and never shown.
 *
 *   PUSH_LISTINGS      what Push health lists: every listing on sale, and one in error or hidden whose push did not arrive
 *   failedPushSkus()   the SKUs that list shows as Dead or Failed
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

const NOT_ARRIVED: Prisma.OutboundSyncQueueWhereInput = { OR: [{ syncStatus: 'FAILED' }, { isDead: true }] }
/** Not on the channel: nothing is for sale there, so an old failed push there needs nobody. */
const NOT_ON_SALE = ['DRAFT', 'ENDED', 'INACTIVE', 'REMOVED', 'NOT_LISTED']

export const PUSH_LISTINGS: Prisma.ChannelListingWhereInput = {
  OR: [{ listingStatus: 'ACTIVE' }, { listingStatus: { notIn: NOT_ON_SALE }, outboundSyncQueue: { some: NOT_ARRIVED } }],
}

export function failedPushSkus(): Promise<number> {
  return prisma.product.count({ where: { channelListings: { some: { AND: [PUSH_LISTINGS, { OR: [{ lastSyncStatus: 'FAILED' }, { outboundSyncQueue: { some: NOT_ARRIVED } }] }] } } } })
}
