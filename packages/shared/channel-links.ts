/**
 * Where an order lives on its channel: the one list of addresses, for every "Open on Amazon". A seller page of the wrong
 * country asks to sign in and ends there. Pure.
 */
import { AMAZON_TLD } from './listing-url.js'

/** "co.uk" for UK; null for a market Nexus does not know. */
export const amazonSite = (market: string | null | undefined): string | null => AMAZON_TLD[(market ?? '').toUpperCase()] ?? null
/** Seller Central of a market; of a market nobody knows, the one all of Europe can use. */
export const sellerCentral = (market: string | null | undefined): string => { const site = amazonSite(market); return site ? `https://sellercentral.amazon.${site}` : 'https://sellercentral-europe.amazon.com' }

/** The buyer's messages about an order, and what they said about it, on Seller Central. */
export const amazonMessages = (market: string | null | undefined, number: string): string => `${sellerCentral(market)}/messaging/inbox?orderId=${encodeURIComponent(number)}`
export const amazonFeedback = (market: string | null | undefined, number: string): string => `${sellerCentral(market)}/feedback-manager/index.html?orderId=${encodeURIComponent(number)}`

export interface ChannelLink { words: string; url: string }
export interface OrderOnChannel { channel: string; marketplace: string | null | undefined; number: string }
/** The order on the channel's own page; null = the channel has none Nexus knows. */
export function orderOnChannel(order: OrderOnChannel): ChannelLink | null {
  const number = encodeURIComponent(order.number)
  if (!order.number) return null
  switch (order.channel) {
    case 'AMAZON': return { words: 'Open on Amazon', url: `${sellerCentral(order.marketplace)}/orders-v3/order/${number}` }
    case 'EBAY': return { words: 'Open on eBay', url: `https://www.ebay.com/mesh/ord/details?orderid=${number}` }
    case 'SHOPIFY': return { words: 'Open in Shopify', url: `https://admin.shopify.com/orders/${number}` }
    case 'ETSY': return { words: 'Open on Etsy', url: `https://www.etsy.com/your/orders/sold?order_id=${number}` }
    default: return null
  }
}
