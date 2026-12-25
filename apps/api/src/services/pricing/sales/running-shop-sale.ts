/**
 * The Shopify listings whose price a sale of Nexus holds right now. Shopify knows no sale: Nexus puts the sale price in and takes it
 * back at the end. Any other price that goes to such a listing (Follow master, the Matrix, a sheet, a rule) ends the sale for the
 * buyers while Pricing still shows it as running. So the price door (`pim/channel-price-write.service.ts`) asks here and leaves the
 * listing as it is, in the words Pricing says (`prices/price-change.ts`). The sale itself, its end and an Undo name their reason.
 */
import type { PrismaClient } from '@prisma/client'
import { dayWords } from '../days-words.js'

export const saleRunsWords = (until: string | null) => `A sale runs here${until ? ` until ${dayWords(until)}` : ''}. End the sale first.`

export async function runningShopSales(db: Pick<PrismaClient, 'priceSaleLine'>, listingIds: readonly string[]): Promise<Map<string, { saleId: string; words: string }>> {
  if (!listingIds.length) return new Map()
  const lines = await db.priceSaleLine.findMany({
    where: { channelListingId: { in: [...listingIds] }, way: 'SHOPIFY', state: 'ON' }, select: { channelListingId: true, saleId: true, sale: { select: { lastDay: true } } },
  })
  return new Map(lines.map((l) => [l.channelListingId!, { saleId: l.saleId, words: saleRunsWords(l.sale.lastDay?.toISOString().slice(0, 10) ?? null) }]))
}
