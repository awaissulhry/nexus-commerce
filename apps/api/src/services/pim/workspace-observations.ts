import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { resolveWorkspaceDestination, type WorkspaceDestination, type WorkspaceDestinationInput } from './workspace-destination.js'
import { userNames } from './publication-history/users.js'
import { workspaceMetadataWhere } from './workspace-history.js'

/**
 * The rows a page is about: its product and, on a family's page, the variants. Sales, stock, prices and most edits are
 * kept on the variants, so a read of the parent row alone said "no orders" and "no activity" about a family that sells.
 */
async function pageRows(productId: string) {
  const [product, variants] = await Promise.all([
    prisma.product.findUnique({ where: { id: productId }, select: { id: true, sku: true } }),
    prisma.product.findMany({ where: { parentId: productId, deletedAt: null }, select: { id: true, sku: true } }),
  ])
  const rows = [...(product ? [product] : [{ id: productId, sku: '' }]), ...variants]
  return { ids: rows.map(r => r.id), variantIds: variants.map(v => v.id), skuOf: new Map(rows.map(r => [r.id, r.sku])) }
}

/** The page rows' listings at the destination: every row's own record of the chosen listing (its alias), not one row's. */
const listingsAt = (destination: WorkspaceDestination, ids: string[]) => ({
  productId: { in: ids }, channel: destination.channel, marketplace: destination.marketplace, channelConnectionId: destination.accountId,
  ...(destination.aliasKey !== null ? { aliasKey: destination.aliasKey } : {}),
})

/**
 * What happened to the shared product: an edit of its own or of a language, and every event that names no channel — a new
 * photo, its axes, its categories, its creation. Those events write no `layer`, and asking for one hid them all.
 */
const saysNothingAt = (field: 'metadata' | 'data', key: string): Prisma.ProductEventWhereInput => ({ OR: [
  { [field]: { equals: Prisma.AnyNull } }, { [field]: { path: [key], equals: Prisma.AnyNull } } ] })
const sharedEvents: Prisma.ProductEventWhereInput = { OR: [
  ...['master', 'language'].map(layer => ({ metadata: { path: ['layer'], equals: layer } })),
  { metadata: { path: ['scope'], equals: 'master' } },
  { AND: [saysNothingAt('metadata', 'layer'), saysNothingAt('metadata', 'channel'), saysNothingAt('data', 'channel'), saysNothingAt('data', 'coordinate')] },
] }

export async function getWorkspaceActivity(input: WorkspaceDestinationInput & { scope?: string; cursor?: string }) {
  const destination = input.scope === 'master' ? null : await resolveWorkspaceDestination(input)
  const { ids, skuOf } = await pageRows(destination?.listing?.productId ?? input.productId)
  const listings = destination ? await prisma.channelListing.findMany({ where: listingsAt(destination, ids), select: { id: true, productId: true } }) : []
  const events = await prisma.productEvent.findMany({ where: { OR: [
    { aggregateType: 'Product', aggregateId: { in: ids }, ...(destination ? workspaceMetadataWhere(destination) : sharedEvents) },
    ...(destination ? [{ aggregateType: 'ChannelListing', aggregateId: { in: listings.map(l => l.id) }, ...workspaceMetadataWhere(destination) }] : []),
  ] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 101,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}) })
  const productOf = new Map(listings.map(l => [l.id, l.productId]))
  const page = events.slice(0, 100)
  const userOf = (event: { metadata: unknown }) => (event.metadata as { userId?: unknown } | null)?.userId
  const names = await userNames(page.map(userOf).map(id => (typeof id === 'string' ? id : null)))
  return { events: page.map(event => ({ ...event, who: names.get(String(userOf(event))) ?? null, sku: skuOf.get(productOf.get(event.aggregateId) ?? event.aggregateId) || null })),
    nextCursor: events.length > 100 ? events[99].id : null,
    coverageNote: destination
      ? 'Changes made for this market and account. Older changes that did not say their account are not in this list.'
      : 'Changes to the shared product. Changes made for one market are on that market’s Activity.' }
}

/** What an order's marketplace must be for this destination. eBay never says which site an order came from
 * (`ebay-order-writer`), so its sales are the whole account's; a store's orders carry no marketplace at all. */
const orderMarket = (destination: WorkspaceDestination) => destination.channel === 'EBAY'
  ? Prisma.sql`TRUE` : Prisma.sql`COALESCE(o.marketplace, 'GLOBAL') = ${destination.marketplace}`

/** Reads from the existing order, inventory and listing owners; it creates no aggregate
 * or pricing state. Account-less traffic/advertising/quality observations are not reused. */
export async function getWorkspacePerformance(input: WorkspaceDestinationInput & { days: number }) {
  const destination = await resolveWorkspaceDestination(input)
  const productId = destination.listing?.productId ?? input.productId
  const { ids, variantIds, skuOf } = await pageRows(productId)
  const cutoff = new Date(Date.now() - input.days * 86400_000)
  // Order lines carry account/product attribution, but no listing-alias attribution.
  const attributed = !destination.listing && destination.aliasKey === null
  // The value of a line: `price` is one piece, but an eBay line holds the price of the whole line. The reading that fits the
  // order's total is the right one, as in Insights (services/numbers/definition.ts, lineValues).
  const lineValue = Prisma.sql`CASE WHEN CASE WHEN COALESCE(o."totalPrice", 0) <= 0 THEN o.channel::text = 'EBAY'
        ELSE ABS(t.whole - o."totalPrice") < ABS(t.each - o."totalPrice") END THEN i.price ELSE i.price * i.quantity END`
  const orderLines = Prisma.sql`FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
      JOIN LATERAL (SELECT SUM(x.price) AS whole, SUM(x.price * x.quantity) AS each FROM "OrderItem" x WHERE x."orderId" = o.id) t ON TRUE
      WHERE i."productId" IN (${Prisma.join(ids)}) AND o."channelConnectionId" = ${destination.accountId}
        AND o.channel::text = ${destination.channel} AND ${orderMarket(destination)}
        AND COALESCE(o."purchaseDate", o."createdAt") >= ${cutoff} AND o.status::text <> 'CANCELLED'`
  const [listings, stock, atAmazon, sales, perRow] = await Promise.all([
    prisma.channelListing.findMany({ where: listingsAt(destination, ids), select: { id: true, productId: true, aliasKey: true, price: true, priceOverride: true } }),
    prisma.stockLevel.aggregate({ where: { productId: { in: ids } }, _sum: { available: true } }),
    prisma.stockLevel.aggregate({ where: { productId: { in: ids }, location: { type: 'AMAZON_FBA' } }, _sum: { available: true } }),
    attributed ? prisma.$queryRaw<Array<{ currency: string | null; units: bigint; revenue: Prisma.Decimal; orders: bigint }>>(Prisma.sql`
      SELECT o."currencyCode" AS currency, SUM(i.quantity)::bigint AS units,
        SUM(${lineValue}) AS revenue, COUNT(DISTINCT o.id)::bigint AS orders
      ${orderLines}
      GROUP BY o."currencyCode" ORDER BY revenue DESC`) : Promise.resolve(null),
    attributed && variantIds.length ? prisma.$queryRaw<Array<{ productId: string; currency: string | null; units: bigint; revenue: Prisma.Decimal }>>(Prisma.sql`
      SELECT i."productId" AS "productId", o."currencyCode" AS currency, SUM(i.quantity)::bigint AS units, SUM(${lineValue}) AS revenue
      ${orderLines}
      GROUP BY i."productId", o."currencyCode"`) : Promise.resolve([]),
  ])
  // A family's prices are its variants' (the parent is not buyable): the range per listing. No variant here: the row itself.
  const variantListings = listings.filter(l => variantIds.includes(l.productId))
  const prices = new Map<string, { id: string; aliasKey: string; currency: string; price: number | null; priceTo?: number }>()
  for (const l of variantListings.length ? variantListings : listings) {
    const own = l.priceOverride ?? l.price, price = own === null ? null : Number(own)
    const row = prices.get(l.aliasKey) ?? { id: l.id, aliasKey: l.aliasKey, currency: destination.currency, price: null }
    if (price !== null) {
      const high = Math.max(row.priceTo ?? row.price ?? price, price)
      row.price = Math.min(row.price ?? price, price)
      if (high > row.price) row.priceTo = high
    }
    prices.set(l.aliasKey, row)
  }
  const wholeAccount = destination.channel === 'EBAY'
  return { productId, days: input.days, variantCount: variantIds.length,
    inventoryAvailable: stock._sum.available, amazonAvailable: atAmazon._sum.available,
    prices: [...prices.values()],
    sales: sales?.map(s => ({ currency: s.currency, units: Number(s.units), revenue: Number(s.revenue), orders: Number(s.orders) })) ?? null,
    variants: variantIds.map(id => ({ id, sku: skuOf.get(id) ?? '',
      units: perRow.filter(r => r.productId === id).reduce((sum, r) => sum + Number(r.units), 0),
      revenue: perRow.filter(r => r.productId === id).map(r => ({ currency: r.currency, amount: Number(r.revenue) })) }))
      .sort((a, b) => b.units - a.units || a.sku.localeCompare(b.sku)),
    salesNote: sales === null
      ? 'An order does not say which of your listings on this market sold it. Show all listings to see the sales of this product here.'
      : wholeAccount
        ? 'eBay does not say on which eBay market an order was made. These are the sales of this product on the whole eBay account. Cancelled orders are not counted.'
        : 'The sales of this product on this account and market. Cancelled orders are not counted.',
    observationNote: 'Visits, ads, the buy box and quality are not measured for one market. Performance on Shared product shows what Nexus has.' }
}
