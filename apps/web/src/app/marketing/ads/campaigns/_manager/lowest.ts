/** What a shop takes at the least. A number under it is said at its field, before it is sent; the server says the same, in the same words. */
import { SPONSORED_PRODUCTS } from '@nexus/shared/ads-ad-product'
import { marketLimitsOf } from '@nexus/shared/ads-market-limits'
import { money } from './format'

export interface At { channel: string; market?: string | null; currency?: string | null; kind?: string }
const EBAY_BID = 5
/** Null: any number over 0, or nobody knows (a budget of eBay, a market without a checked table; Brands and Display cannot be changed here). */
export function lowestOf(at: At, what: 'bid' | 'budget'): number | null {
  if (at.channel === 'EBAY') return what === 'bid' ? EBAY_BID : null
  if (at.kind && !at.kind.startsWith('sp')) return null
  const limits = marketLimitsOf(at.market)?.adProducts[SPONSORED_PRODUCTS]
  return (what === 'bid' ? limits?.bid.min : limits?.dailyBudget.min) ?? null
}
/** "€0.50 is under Amazon’s lowest budget, €1.00". Null: it is not. */
export function underLowest(at: At, what: 'bid' | 'budget', cents: number): string | null {
  const least = lowestOf(at, what)
  return least != null && cents < least ? `${money(cents, at.currency ?? 'EUR')} is under ${at.channel === 'EBAY' ? 'eBay' : 'Amazon'}’s lowest ${what}, ${money(least, at.currency ?? 'EUR')}` : null
}
