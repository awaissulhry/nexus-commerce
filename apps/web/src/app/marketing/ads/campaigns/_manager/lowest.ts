/** What a shop takes at the least and at the most. A number outside of it is said at its field, before it is sent; the server says the same, in the same words. */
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
/** The most Amazon takes. Null: nobody here knows it (eBay, a market without a checked table, Brands and Display). */
export const highestOf = (at: At, what: 'bid' | 'budget'): number | null => {
  if (at.channel === 'EBAY' || (at.kind && !at.kind.startsWith('sp'))) return null
  const limits = marketLimitsOf(at.market)?.adProducts[SPONSORED_PRODUCTS]
  return (what === 'bid' ? limits?.bid.max : limits?.dailyBudget.max) ?? null
}
/** "€0.50 is under Amazon’s lowest budget, €1.00", "€90,000.00 is over Amazon’s highest bid, €1,000.00". Null: the shop takes it. */
export function outsideShop(at: At, what: 'bid' | 'budget', cents: number): string | null {
  const least = lowestOf(at, what), most = highestOf(at, what), shop = at.channel === 'EBAY' ? 'eBay' : 'Amazon', m = (n: number) => money(n, at.currency ?? 'EUR')
  if (least != null && cents < least) return `${m(cents)} is under ${shop}’s lowest ${what}, ${m(least)}`
  return most != null && cents > most ? `${m(cents)} is over ${shop}’s highest ${what}, ${m(most)}` : null
}
