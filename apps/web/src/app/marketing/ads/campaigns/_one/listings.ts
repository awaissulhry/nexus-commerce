/** The ads of an eBay campaign as the listings the eBay windows take (rates, cost, match, take out). Pure (`one.vitest.test.ts`). */
import type { AdsManagerAdLine } from '@nexus/shared/ads-manager'
import type { EbayListing } from '../_manager/ebayListings'

export const marketplaceOf = (market: string | null): string => `EBAY_${market === 'UK' ? 'GB' : market ?? 'IT'}`
export function listingOf(a: AdsManagerAdLine): EbayListing {
  return {
    key: a.key, itemId: a.shopItem ?? a.id, marketplace: marketplaceOf(a.market), market: a.market ?? '', title: a.product?.name ?? a.name, label: a.listing?.label ?? 'Listing', main: !a.listing?.aliasId, priceCents: a.priceCents, currency: a.currency ?? 'EUR', stock: a.stock, imageUrl: a.product?.imageUrl ?? null,
    matched: !!a.product, productId: a.product?.id ?? null, hasCost: a.losesOverPct != null || !!a.noRate, costCents: null, losesOver: a.losesOverPct, losesOverTax: a.losesOverTax, ...(a.noRate ? { noRate: true as const } : {}),
    runs: [{ id: a.campaign.id, name: a.campaign.name, general: true, hidden: !!a.listing?.hidden, ratePct: a.listing?.ratePct ?? null }],
    views: a.numbers.views ?? 0, clicks: a.numbers.clicks ?? 0, orders: a.numbers.orders ?? 0, feesCents: a.numbers.spendCents ?? null, salesCents: a.numbers.salesCents ?? null, acos: a.numbers.acos ?? null,
  }
}
