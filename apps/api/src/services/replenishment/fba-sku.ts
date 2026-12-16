/**
 * Is this SKU sold on FBA? ONE answer for the supply status (its Amazon lane) and the FBA send quantity (the FBA SKUs,
 * the proposals and the runs), so no page calls a SKU "not sold on FBA" while another one sends it.
 *
 * In this order:
 *   1. It has units at Amazon FBA, or on their way there → yes.
 *   2. It has active Offers on Amazon → the Offers decide: FBA when one is FBA. They are newer than a listing's own mark.
 *   3. It has a live Amazon listing sold FBA → yes, also with nothing left at Amazon. This is the sold-out SKU: the stock
 *      alone would call it a SKU of our own warehouse. A listing with no method of its own takes the product's.
 *   4. No Offer and no stock anywhere → the product's own mark (as deriveFulfillmentMethod answers it).
 *
 * Live = published, and not ended, removed or closed, and not a draft that never went live. INACTIVE is live: Amazon says
 * it of an FBA listing that ran out. Read only.
 */
import type { Prisma } from '@prisma/client'
import type prisma from '../../db.js'

type Db = Pick<typeof prisma, 'product' | 'offer' | 'channelListing' | 'stockLevel'>

export interface FbaSkuFacts {
  /** Units at any Amazon FBA location. */
  fbaStock: number
  /** Units anywhere else. */
  otherStock: number
  /** The methods of its active Offers on Amazon / on any channel. */
  amazonOffers: ReadonlySet<string>
  offers: ReadonlySet<string>
  /** A live Amazon listing is sold FBA. */
  liveFbaListing: boolean
  /** The product's own mark. */
  productMethod: string | null
}

export function isFbaSku(facts: FbaSkuFacts | undefined, fbaInbound: number): boolean {
  if (fbaInbound > 0) return true
  if (!facts) return false
  if (facts.fbaStock > 0 || facts.offers.has('FBA')) return true
  if (facts.amazonOffers.size > 0) return false
  if (facts.liveFbaListing) return true
  return facts.offers.size === 0 && facts.otherStock <= 0 && facts.productMethod === 'FBA'
}

/** An Amazon listing that Amazon holds now (see the header). */
export const LIVE_AMAZON_LISTING = {
  channel: 'AMAZON', isPublished: true, offerClosedAt: null,
  listingStatus: { notIn: ['ENDED', 'REMOVED', 'NOT_LISTED'] },
  NOT: { listingStatus: { in: ['DRAFT', 'PENDING', 'ERROR'] }, externalListingId: null },
} satisfies Prisma.ChannelListingWhereInput

/** Every product that `isFbaSku` can say yes to, for a read with no ids (a superset: ask `isFbaSku` after). */
export const MAYBE_FBA_SKU = {
  OR: [
    { fulfillmentMethod: 'FBA' }, { fulfillmentChannel: 'FBA' },
    { stockLevels: { some: { location: { type: 'AMAZON_FBA' } } } },
    { fbaInventoryDetails: { some: { condition: 'INBOUND', fulfillmentCenterId: 'ALL' } } },
    { channelListings: { some: { channel: 'AMAZON', fulfillmentMethod: 'FBA' } } },
    { channelListings: { some: { offers: { some: { fulfillmentMethod: 'FBA', isActive: true } } } } },
  ],
} satisfies Prisma.ProductWhereInput

export async function readFbaSkuFacts(db: Db, productIds: readonly string[]): Promise<Map<string, FbaSkuFacts>> {
  const out = new Map<string, FbaSkuFacts>()
  if (productIds.length === 0) return out
  const ids = [...productIds]
  const [products, offers, listings, levels] = await Promise.all([
    db.product.findMany({ where: { id: { in: ids } }, select: { id: true, fulfillmentMethod: true, fulfillmentChannel: true } }),
    db.offer.findMany({ where: { isActive: true, channelListing: { productId: { in: ids } } }, select: { fulfillmentMethod: true, channelListing: { select: { productId: true, channel: true } } } }),
    db.channelListing.findMany({ where: { ...LIVE_AMAZON_LISTING, productId: { in: ids } }, select: { productId: true, fulfillmentMethod: true } }),
    db.stockLevel.findMany({ where: { productId: { in: ids }, quantity: { gt: 0 } }, select: { productId: true, quantity: true, location: { select: { type: true } } } }),
  ])
  const facts = new Map(products.map((p) => [p.id, {
    fbaStock: 0, otherStock: 0, amazonOffers: new Set<string>(), offers: new Set<string>(), liveFbaListing: false, productMethod: p.fulfillmentMethod as string | null,
  }]))
  for (const o of offers) {
    const f = facts.get(o.channelListing.productId)
    f?.offers.add(o.fulfillmentMethod)
    if (o.channelListing.channel === 'AMAZON') f?.amazonOffers.add(o.fulfillmentMethod)
  }
  const legacyMark = new Map(products.map((p) => [p.id, p.fulfillmentChannel as string | null]))
  for (const l of listings) {
    const f = facts.get(l.productId)
    if (f && (l.fulfillmentMethod ?? f.productMethod ?? legacyMark.get(l.productId)) === 'FBA') f.liveFbaListing = true
  }
  for (const l of levels) {
    const f = facts.get(l.productId)
    if (!f) continue
    if (l.location.type === 'AMAZON_FBA') f.fbaStock += l.quantity
    else f.otherStock += l.quantity
  }
  return facts
}
