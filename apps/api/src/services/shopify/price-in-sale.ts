/**
 * A price on its way to the store while a sale of Nexus runs there ("Review and synchronize", and Claude's send, which is the same one).
 * Shopify knows no sale: Nexus put the sale price in, so another price ends the sale for the buyers while Pricing still shows it as running. Every
 * price door asks `runningShopSales`; the linked send reaches the store beside that door (`information-gateway.ts`), so it asks here.
 */
import type { PrismaClient } from '@prisma/client'
import type { NativeEdit } from '@nexus/shared/shopify-information'
import { runningShopSales } from '../pricing/sales/running-shop-sale.js'
import { object, PUBLISH_KEY } from './content-workspace.service.js'

export interface FamilyRow { id: string; productId: string; externalListingId: string | null; platformAttributes: unknown; product: { id: string; sku: string; parentId: string | null } }
type Db = Pick<PrismaClient, 'channelListing' | 'priceSaleLine'>
export interface FamilyPlace { accountId?: string | null; aliasKey?: string | null; familyId: string }

/** The listings of one family in one store, each with its product. */
export const familyListings = (db: Pick<PrismaClient, 'channelListing'>, { accountId, aliasKey, familyId }: FamilyPlace) => db.channelListing.findMany({
  where: { channel: 'SHOPIFY', marketplace: 'GLOBAL', channelConnectionId: accountId, aliasKey: aliasKey ?? '', product: { deletedAt: null, OR: [{ id: familyId }, { parentId: familyId }] } },
  select: { id: true, productId: true, externalListingId: true, platformAttributes: true, product: { select: { id: true, sku: true, parentId: true } } } }) as unknown as Promise<FamilyRow[]>

const variantGid = (value: unknown) => typeof value === 'string' && /^(gid:\/\/shopify\/ProductVariant\/)?\d+$/.test(value) ? value.startsWith('gid:') ? value : `gid://shopify/ProductVariant/${value}` : null
/** The listing of a store variant, from the ids that Nexus keeps. */
export function variantListings(rows: readonly FamilyRow[], familyId: string): Map<string, FamilyRow> {
  const out = new Map<string, FamilyRow>(), published = object(object(rows.find((r) => r.productId === familyId)?.platformAttributes)[PUBLISH_KEY]).variantIds
  for (const row of rows) { const gid = variantGid(object(row.platformAttributes).variantId) ?? variantGid(object(published)[row.productId]); if (gid && row.product) out.set(gid, row) }
  return out
}

/** Why these edits cannot go now, in the words of the price door, each size by its SKU; null = no sale holds any of them. Nothing is read when no price is among them. */
export async function priceInSale(db: Db, place: FamilyPlace, edits: readonly Pick<NativeEdit, 'ownerId' | 'field'>[] | undefined): Promise<string | null> {
  const prices = (edits ?? []).filter((e) => e.field === 'price' || e.field === 'compareAtPrice')
  if (!prices.length) return null
  const listings = variantListings(await familyListings(db, place), place.familyId), rows = [...new Set(prices.flatMap((e) => listings.get(e.ownerId) ?? []))]
  const held = await runningShopSales(db, rows.map((r) => r.id)), byWords = new Map<string, string[]>()
  for (const row of rows) { const words = held.get(row.id)?.words; if (words) byWords.set(words, [...(byWords.get(words) ?? []), row.product.sku]) }
  return [...byWords].map(([words, skus]) => `${skus.length > 8 ? `${skus.slice(0, 8).join(', ')} and ${skus.length - 8} more` : skus.join(', ')}: ${words}`).join(' ') || null
}
