/**
 * The language a buyer of an order is written to, and the one the page behind a link of our mail speaks: the order's market,
 * else the country the parcel goes to (an own shop's order names no market). One rule for the mails and the pages, so a German
 * mail never opens an Italian page.
 */
import { isMessageLanguage, languageOfPlace, type MessageLanguage } from '@nexus/shared/message-language'
import { shipToCountryOf } from '../orders/ship-to.js'

export type BuyerLanguage = MessageLanguage

/** Belgium speaks several languages; a buyer of its market has always been written to in French. */
const BELGIUM: BuyerLanguage = 'fr'

export interface LanguageOrder { marketplace?: string | null; shippingAddress?: unknown; shippingAddressOverride?: unknown }

export function buyerLanguageOf(order: LanguageOrder): BuyerLanguage {
  if ((order.marketplace ?? '').trim().toUpperCase() === 'BE') return BELGIUM
  return languageOfPlace(order.marketplace, shipToCountryOf(order))
}

/** A language asked for by a link or a page; anything else is none. */
export const askedLanguage = (value: unknown): BuyerLanguage | null => (isMessageLanguage(value) ? value : null)
