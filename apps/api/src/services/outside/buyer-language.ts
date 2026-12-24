/**
 * The language a buyer of an order is written to, and the one the page behind a link of our mail speaks: the order's market,
 * else the country the parcel goes to (an own shop's order names no market). One rule for the mails and the pages, so a German
 * mail never opens an Italian page.
 */
import { isMessageLanguage, languageOfPlace, type MessageLanguage } from '@nexus/shared/message-language'
import { shipToCountryOf } from '../orders/ship-to.js'

export type BuyerLanguage = MessageLanguage

/** The markets the "How was it?" mail has always known; Belgium is written to in French there. */
const OF_MARKET: Record<string, BuyerLanguage> = { IT: 'it', DE: 'de', AT: 'de', FR: 'fr', BE: 'fr', ES: 'es', UK: 'en', GB: 'en', IE: 'en' }

export interface LanguageOrder { marketplace?: string | null; shippingAddress?: unknown; shippingAddressOverride?: unknown }

export function buyerLanguageOf(order: LanguageOrder): BuyerLanguage {
  const market = OF_MARKET[(order.marketplace ?? '').trim().toUpperCase()]
  return market ?? languageOfPlace(order.marketplace, shipToCountryOf(order))
}

/** A language asked for by a link or a page; anything else is none. */
export const askedLanguage = (value: unknown): BuyerLanguage | null => (isMessageLanguage(value) ? value : null)
