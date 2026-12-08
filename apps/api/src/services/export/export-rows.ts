/**
 * EXP-1b (Bulk Operations, 2026-12-08) — the rows of a Listings file and of a Stock file. Read only.
 *
 *   Listings  one row per channel listing: SKU, product, channel, market, channel SKU, Item ID / ASIN, price, sale price,
 *             quantity, status, fulfilment, last synced.
 *   Stock     one row per SKU × location: SKU, product, location, location type (own warehouse, Amazon FBA, …),
 *             on hand, reserved, available, reorder point, last updated. Amazon FBA stock is only read, never written.
 *
 * Rows are flat objects whose keys are the column ids the Exports page offers (`apps/web/.../exports/exportsModel.ts`).
 * A product in the recycle bin is left out. Money columns still follow the creator's rights (`export-rights.ts`).
 */

import type { Prisma, PrismaClient } from '@prisma/client'

/** The most rows one file holds (the Products file's cap). */
export const EXPORT_ROW_CAP = 50_000

const LOCATION_TYPE: Record<string, string> = {
  WAREHOUSE: 'Own warehouse',
  AMAZON_FBA: 'Amazon FBA',
  SHOPIFY_LOCATION: 'Shopify location',
  CHANNEL_RESERVED: 'Held for a channel',
}

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }

export function locationTypeWord(type: string): string {
  return LOCATION_TYPE[type] ?? type
}

export function channelWord(channel: string): string {
  return CHANNEL[channel] ?? channel
}

/** The product filters every file shares: brand, product type, a list of SKUs; never a product in the recycle bin. */
export function productWhere(filters: Record<string, unknown> | null, withStatus: boolean): Prisma.ProductWhereInput {
  const where: Prisma.ProductWhereInput = { deletedAt: null }
  if (!filters || typeof filters !== 'object') return where
  if (withStatus && typeof filters.status === 'string') where.status = filters.status
  if (typeof filters.brand === 'string') where.brand = filters.brand
  if (typeof filters.productType === 'string') where.productType = filters.productType
  if (Array.isArray(filters.skuIn)) where.sku = { in: filters.skuIn as string[] }
  return where
}

const isoOrNull = (value: Date | null | undefined) => (value ? value.toISOString() : null)

/** One row per channel listing. `filters.listingStatus` picks the listing's status; brand / type / SKUs the product's. */
export async function listingRows(db: PrismaClient, filters: Record<string, unknown> | null): Promise<Record<string, unknown>[]> {
  const where: Prisma.ChannelListingWhereInput = { product: productWhere(filters, false) }
  if (filters && typeof filters.listingStatus === 'string') where.listingStatus = filters.listingStatus
  const listings = await db.channelListing.findMany({
    where,
    select: {
      channel: true, marketplace: true, channelSku: true, externalListingId: true, price: true, salePrice: true,
      quantity: true, listingStatus: true, fulfillmentMethod: true, lastSyncedAt: true,
      product: { select: { sku: true, name: true, brand: true } },
    },
    orderBy: [{ product: { sku: 'asc' } }, { channel: 'asc' }, { marketplace: 'asc' }],
    take: EXPORT_ROW_CAP,
  })
  return listings.map((l) => ({
    sku: l.product.sku,
    productName: l.product.name,
    brand: l.product.brand,
    channel: channelWord(l.channel),
    market: l.marketplace,
    channelSku: l.channelSku,
    itemId: l.externalListingId,
    price: l.price == null ? null : Number(l.price),
    salePrice: l.salePrice == null ? null : Number(l.salePrice),
    quantity: l.quantity,
    listingStatus: l.listingStatus,
    fulfilment: l.fulfillmentMethod,
    lastSyncedAt: isoOrNull(l.lastSyncedAt),
  }))
}

/** One row per SKU × location (a size's own SKU when the stock is held per size). Status / brand / type: the product's. */
export async function stockRows(db: PrismaClient, filters: Record<string, unknown> | null): Promise<Record<string, unknown>[]> {
  const levels = await db.stockLevel.findMany({
    where: { product: productWhere(filters, true) },
    select: {
      quantity: true, reserved: true, available: true, reorderThreshold: true, lastUpdatedAt: true,
      product: { select: { sku: true, name: true, brand: true } },
      variation: { select: { sku: true } },
      location: { select: { code: true, name: true, type: true } },
    },
    orderBy: [{ product: { sku: 'asc' } }, { location: { code: 'asc' } }],
    take: EXPORT_ROW_CAP,
  })
  return levels.map((s) => ({
    sku: s.variation?.sku ?? s.product.sku,
    productName: s.product.name,
    brand: s.product.brand,
    location: s.location.name,
    locationCode: s.location.code,
    locationType: locationTypeWord(s.location.type),
    quantity: s.quantity,
    reserved: s.reserved,
    available: s.available,
    reorderThreshold: s.reorderThreshold,
    lastUpdatedAt: isoOrNull(s.lastUpdatedAt),
  }))
}
