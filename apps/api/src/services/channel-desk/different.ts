/**
 * Channels › "Not the same on eBay": the live listings of one account where the last comparison found another value on the
 * channel than Nexus holds (`ChannelDrift`), each value side by side. A refused price or a change that did not arrive is not
 * here: it stands in Problems with its cause and its button. Nothing is asked at the channel: these are the finds of the
 * comparison jobs, and each row says when.
 *
 * Sending goes through "Send again" of listings (`services/sync-logs/listing-send-again.service.ts`): it says per listing what
 * may go and what not. Texts and photos do not go from here: Publish in the product studio shows them first.
 */
import type { Prisma } from '@prisma/client'
import { placeName } from '@nexus/shared/listing-readiness'
import prisma from '../../db.js'
import { differsOf } from '../pim/listing-readiness-live.service.js'
import { contentDriftFieldLabel } from '../channel-drift/content-drift-view.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'

export const DIFFERENT_MAX = 200
const VALUE: Record<string, { label: string; kind: 'stock' | 'price' }> = { quantity: { label: 'Stock', kind: 'stock' }, price: { label: 'Price', kind: 'price' } }

export interface DifferentValue { label: string; ours: string | null; theirs: string | null; kind: 'stock' | 'price' | 'other'; foundAt: string | null }
export interface DifferentRow { listingId: string; productId: string; name: string; detail: string; photo: string | null; place: string; market: string; values: DifferentValue[]; checkedAt: string }
export interface DifferentView { rows: DifferentRow[]; total: number }

/** The live listings of an account; the main account also holds the old rows that name no account. */
export const listingsOfAccount = (account: { id: string; channel: string; isMain: boolean }): Prisma.ChannelListingWhereInput => ({
  channel: account.channel, listingStatus: 'ACTIVE', product: { deletedAt: null },
  ...(account.isMain ? { OR: [{ channelConnectionId: account.id }, { channelConnectionId: null }] } : { channelConnectionId: account.id }),
})

export async function readDifferent(account: { id: string; channel: string; isMain: boolean }): Promise<DifferentView> {
  const where: Prisma.ChannelDriftWhereInput = { driftCount: { gt: 0 }, channelListing: listingsOfAccount(account) }
  const [total, drifts] = await Promise.all([
    prisma.channelDrift.count({ where }),
    prisma.channelDrift.findMany({ where, orderBy: { lastCheckedAt: 'desc' }, take: DIFFERENT_MAX, select: { channelListingId: true, driftCount: true, driftedFields: true, lastCheckedAt: true, channelListing: { select: { productId: true, marketplace: true, product: { select: { sku: true, name: true } } } } } }),
  ])
  const faces = await lineProducts(drifts.map((d) => d.channelListing.productId))
  return {
    total,
    rows: drifts.map((d) => {
      const { productId, marketplace, product } = d.channelListing, face = productOf(faces, productId)
      return {
        listingId: d.channelListingId, productId, name: face.title ?? product.name ?? product.sku, detail: [product.sku, face.variant].filter(Boolean).join(' · '), photo: face.thumbnailUrl,
        place: placeName(account.channel, marketplace), market: marketplace, checkedAt: d.lastCheckedAt.toISOString(),
        values: differsOf(d.driftCount, d.driftedFields).map((v) => ({ label: VALUE[v.field]?.label ?? contentDriftFieldLabel(v.field), kind: VALUE[v.field]?.kind ?? 'other', ours: v.nexus, theirs: v.channel, foundAt: v.foundAt })),
      }
    }),
  }
}
