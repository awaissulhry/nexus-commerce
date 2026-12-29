/**
 * What is still on sale among products somebody is about to delete. Moving a product to Deleted never takes its listings off
 * the channels (a person may restore it minutes later), so the question must name the true number before the press.
 *
 * The rule is the Deleted list's (`deleted-products.service.ts`, `usedIn.liveListings`): a listing that is ACTIVE and really
 * is on the channel (`sellingRisk`). A main product counts with its variations, as the delete takes them along. Read only.
 */
import { sellingRisk } from '@nexus/shared/listing-risk'
import prisma from '../../db.js'

export const SELLING_NOW_MAX = 200
export interface SellingNow {
  /** The named products with a listing that sells (themselves or a variation of theirs). */
  products: number
  /** The channels they sell on, each once, most listings first. */
  channels: string[]
  listings: number
}

export async function sellingNow(productIds: readonly string[]): Promise<SellingNow> {
  const named = [...new Set(productIds)]
  if (named.length === 0) return { products: 0, channels: [], listings: 0 }
  const variations = await prisma.product.findMany({ where: { parentId: { in: named }, deletedAt: null }, select: { id: true, parentId: true } })
  const ownerOf = new Map<string, string>(variations.map((v) => [v.id, v.parentId!]))
  // A product named itself stands for itself, also when its main product is named too: it is one listing either way.
  const rows = await prisma.channelListing.findMany({
    where: { productId: { in: [...new Set([...named, ...ownerOf.keys()])] }, listingStatus: 'ACTIVE' },
    select: { productId: true, channel: true, marketplace: true, listingStatus: true, externalListingId: true, isPublished: true },
  })
  const products = new Set<string>()
  const channels = new Map<string, number>()
  let listings = 0
  for (const row of rows) {
    if (!sellingRisk(row)) continue
    listings += 1
    channels.set(row.channel, (channels.get(row.channel) ?? 0) + 1)
    if (named.includes(row.productId)) products.add(row.productId)
    const owner = ownerOf.get(row.productId)
    if (owner) products.add(owner)
  }
  return { products: products.size, channels: [...channels].sort((a, b) => b[1] - a[1]).map(([channel]) => channel), listings }
}
