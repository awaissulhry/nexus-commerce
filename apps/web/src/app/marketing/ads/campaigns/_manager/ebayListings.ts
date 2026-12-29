/**
 * eBay's listings as the Ad Manager shows them: every listing that is for sale, with or without an ad, under its product
 * and market. A product can have several listings (its aliases in Commerce): they share one stock, and each has its own rate,
 * cost and sales. Pure (`ebayListings.vitest.test.ts`); read by `GET /ebay-ads/products` and the ads of the manager's list.
 */
import type { AdsManagerAdLine } from '@nexus/shared/ads-manager'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { whole } from '../../_shared/whole'

/** One listing of `GET /ebay-ads/products`. */
export interface WireListing {
  itemId: string; marketplace: string; title: string | null; priceCents: number | null; currency: string; quantity: number | null; matchStatus: string; imageUrl: string | null
  listing: { linked: boolean; productId?: string | null; name?: string | null; aliasId: string | null; label: string } | null
  /** Not there: this person may not see margins. The same for the cost (costs) and the fees and sales of the ads (ad spend). */
  breakEvenAdRatePct?: number | null; /** Both numbers, with the tax and without; not there while the tax is not known. */ breakEvenTax?: AdsTaxPair; economicsStatus: string | null
  campaigns: Array<{ id: string; name: string; fundingModel: string; adHidden: boolean }>
  metrics: { impressions: number; clicks: number; adFeesCents?: number; salesCents?: number; soldQty: number; acosPct?: number | null }
}
export interface WireListings { products: Array<{ productId: string; sku: string | null; name: string | null; hasCost: boolean; costPriceCents?: number | null; listings: WireListing[] }>; unmatchedListings: WireListing[]; freshness?: unknown }

export interface EbayListing {
  key: string; itemId: string; marketplace: string; market: string; title: string; label: string; main: boolean; priceCents: number | null; currency: string; stock: number | null; imageUrl: string | null
  matched: boolean; productId: string | null; hasCost: boolean; /** undefined: this person may not see costs. */ costCents: number | null | undefined
  /** The ads may take this part of a sale before it loses money. null: the cost is not known. undefined: this person may not see margins. */
  losesOver: number | null | undefined
  losesOverTax?: AdsTaxPair
  /** It has its cost, but Nexus has no exchange rate for the money of the listing: to add a cost would not help. */
  noRate?: true
  runs: Array<{ id: string; name: string; general: boolean; hidden: boolean; ratePct: number | null }>
  views: number; clicks: number; orders: number; /** null: not read, or not for this person. */ feesCents: number | null; salesCents: number | null; acos: number | null
}
export interface ListingGroup { key: string; name: string; market: string; imageUrl: string | null; stock: number | null; listings: EbayListing[]; /** The one with the most orders, when there is more than one to compare. */ best: EbayListing | null }

/** Why nobody can say what a sale of it leaves, though its cost is known. */
export const NO_RATE = 'Nexus has no exchange rate for the money of this listing, so it does not know what a sale of it leaves for ads'
/** The page cannot say if a rate is too high, and the server may still refuse it: this person may not see what a sale earns, or there is no exchange rate. */
export const mayNeedWhy = (l: Pick<EbayListing, 'losesOver' | 'noRate'>): boolean => l.losesOver === undefined || (l.losesOver === null && !!l.noRate)

export const marketOf = (marketplace: string): string => marketplace.replace(/^EBAY_/, '').replace(/^GB$/, 'UK')

/** Rates stand with the ads of a campaign, by the listing's number. */
export function ratesOf(ads: readonly AdsManagerAdLine[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const a of ads) if (a.shopItem && a.listing?.ratePct != null) out.set(`${a.campaign.id}:${a.shopItem}`, a.listing.ratePct)
  return out
}

export function listingGroups(wire: WireListings, rates: ReadonlyMap<string, number>): ListingGroup[] {
  const one = (l: WireListing, p: WireListings['products'][number] | null): EbayListing => ({
    key: `${l.marketplace}:${l.itemId}`, itemId: l.itemId, marketplace: l.marketplace, market: marketOf(l.marketplace), title: l.title ?? l.itemId, label: l.listing?.label ?? 'Listing', main: !l.listing?.aliasId && !!l.listing?.linked,
    priceCents: l.priceCents, currency: l.currency, stock: l.quantity, imageUrl: l.imageUrl, matched: !!p, productId: l.listing?.productId ?? p?.productId ?? null, hasCost: !!p?.hasCost, costCents: p ? p.costPriceCents : null, losesOver: l.breakEvenAdRatePct, losesOverTax: l.breakEvenTax, ...(l.economicsStatus === 'MISSING_RATE' ? { noRate: true as const } : {}),
    runs: l.campaigns.map((c) => ({ id: c.id, name: c.name, general: c.fundingModel === 'COST_PER_SALE', hidden: c.adHidden, ratePct: rates.get(`${c.id}:${l.itemId}`) ?? null })),
    views: l.metrics.impressions, clicks: l.metrics.clicks, orders: l.metrics.soldQty, feesCents: l.metrics.adFeesCents ?? null, salesCents: l.metrics.salesCents ?? null, acos: l.metrics.acosPct ?? null,
  })
  const by = new Map<string, ListingGroup>()
  const add = (l: EbayListing, name: string) => {
    const key = l.matched ? `${l.productId}:${l.market}` : `none:${l.key}`
    const g = by.get(key)
    if (g) g.listings.push(l)
    else by.set(key, { key, name, market: l.market, imageUrl: l.imageUrl, stock: l.stock, listings: [l], best: null })
  }
  for (const p of wire.products) for (const l of p.listings) add(one(l, p), l.listing?.name ?? p.name ?? l.title ?? l.itemId)
  for (const l of wire.unmatchedListings) add(one(l, null), l.title ?? l.itemId)
  const groups = [...by.values()]
  for (const g of groups) {
    g.listings.sort((a, b) => b.orders - a.orders || (b.feesCents ?? 0) - (a.feesCents ?? 0) || a.title.localeCompare(b.title))
    // Two listings with the same name ("Main listing" for two sizes) are told apart by their titles.
    const names = g.listings.map((l) => l.label)
    g.listings.forEach((l) => { if (names.filter((x) => x === l.label).length > 1) { l.label = l.title; l.main = false } })
    g.best = g.listings.length > 1 && g.listings[0]!.orders > 0 ? g.listings[0]! : null
    g.stock = g.listings.some((l) => l.stock == null) ? null : Math.max(...g.listings.map((l) => l.stock!))
  }
  const fees = (g: ListingGroup) => whole(g.listings, (l) => l.feesCents) ?? 0
  return groups.sort((a, b) => fees(b) - fees(a) || a.name.localeCompare(b.name))
}

/** The General campaign that a listing of the group joins: the one of the best listing, else the one of a sister. null: none of them has one. */
export function homeOf(g: ListingGroup): { id: string; name: string; marketplace: string; rate: number } | null {
  for (const l of g.best ? [g.best, ...g.listings] : g.listings) { const r = l.runs.find((x) => x.general); if (r) return { id: r.id, name: r.name, marketplace: l.marketplace, rate: r.ratePct ?? 8 } }
  return null
}

export type ListingFilter = 'matched' | 'unmatched' | 'no_cost' | 'in_ads' | 'no_ads' | 'hidden' | 'main' | 'other' | 'best' | 'loses'
export const LISTING_FILTERS: Record<string, { label: string; options: ReadonlyArray<readonly [ListingFilter, string]> }> = {
  match: { label: 'Product', options: [['matched', 'Matched'], ['unmatched', 'Not matched'], ['no_cost', 'No cost yet']] },
  runs: { label: 'Ads', options: [['in_ads', 'In a campaign'], ['no_ads', 'In no campaign'], ['hidden', 'Hidden, no stock'], ['loses', 'Rate over what it earns']] },
  which: { label: 'Listing', options: [['main', 'Main listing'], ['other', 'Other listings'], ['best', 'The best of each product']] },
}
export const generalRate = (l: EbayListing): number | null => l.runs.find((r) => r.general && r.ratePct != null)?.ratePct ?? null
const FITS: Record<ListingFilter, (l: EbayListing, g: ListingGroup) => boolean> = {
  matched: (l) => l.matched, unmatched: (l) => !l.matched, no_cost: (l) => l.matched && !l.hasCost, in_ads: (l) => l.runs.length > 0, no_ads: (l) => !l.runs.length, hidden: (l) => l.runs.some((r) => r.hidden),
  main: (l) => l.main, other: (l) => !l.main, best: (l, g) => g.best === l || g.listings.length === 1, loses: (l) => { const r = generalRate(l); return r != null && l.losesOver != null && r > l.losesOver },
}
export interface ListingAsk { q: string; picks: Record<string, string[]>; ranges: Record<string, string>; /** The chosen markets; null = all. */ markets: ReadonlySet<string> | null }
const inRange = (r: string | undefined, n: number | null): boolean => { if (!r) return true; const [a, b] = r.split('..'); return n != null && (!a || n >= Number(a)) && (!b || n <= Number(b)) }
/** The groups with the listings that fit; a group without one goes. Inside one filter any tick is enough, all filters count. */
export function askListings(groups: readonly ListingGroup[], ask: ListingAsk): ListingGroup[] {
  const words = ask.q.trim().toLowerCase()
  return groups.flatMap((g) => {
    if (ask.markets && !ask.markets.has(g.market)) return []
    const listings = g.listings.filter((l) => (!words || `${g.name} ${l.title} ${l.label} ${l.itemId}`.toLowerCase().includes(words)) && Object.values(ask.picks).every((xs) => !xs.length || xs.some((x) => FITS[x as ListingFilter]?.(l, g)))
      && inRange(ask.ranges.rate, generalRate(l)) && inRange(ask.ranges.spend, l.feesCents == null ? null : l.feesCents / 100) && inRange(ask.ranges.sales, l.salesCents == null ? null : l.salesCents / 100) && inRange(ask.ranges.orders, l.orders) && inRange(ask.ranges.price, l.priceCents == null ? null : l.priceCents / 100) && inRange(ask.ranges.views, l.views) && inRange(ask.ranges.clicks, l.clicks))
    return listings.length ? [{ ...g, listings }] : []
  })
}
