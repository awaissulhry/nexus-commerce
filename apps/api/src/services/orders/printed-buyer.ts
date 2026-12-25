/**
 * The buyer on a paper whose number keeps no `words`: a number from before paper-buyer.ts. It says what it always said, right or
 * wrong. Every new number keeps its buyer, and never comes here.
 *
 * Until the repair on live a paper took `Order.customerName` for the name (on eBay the buyer's NICKNAME), knew only some spellings
 * of a street, and printed any mail address, also one Nexus made up. From the repair on live reads the channel's own address.
 */
import { shipToOf } from './ship-to.js'

/**
 * The moment of the repair on live: numbers from before it say what they went out with, numbers after it the real name. The
 * repair is not on live yet, so no number is after it. When it comes in from `main`, its day belongs here.
 */
export const REAL_BUYER_SINCE = new Date('9999-01-01T00:00:00.000Z')

export interface PrintedOrder { channel: string; fiscalKind?: string | null; customerName: string; customerEmail: string; shippingAddress: unknown }
/** `province` and `countryCode` are for the XML: undefined = the channel sent none. */
export interface PrintedBuyer { name: string; street: string; postalCode: string; city: string; province?: string; country: string; countryCode?: string; email: string }

/** A mail address is no name, and neither is what Nexus writes when the channel sent none. */
const isName = (name: string | null): boolean => !!name && !name.includes('@') && !/^(amazon customer|ebay buyer|etsy buyer|shopify customer)$/i.test(name.trim())
/** Addresses Nexus made up, and the ones a channel lends for a chat. */
const NOT_THEIRS = /@([\w-]+\.)*(marketplace\.amazon|members\.ebay)\.|\.invalid$/i

/** `issuedAt`: when the paper got its number. */
export function printedBuyer(order: PrintedOrder, issuedAt: Date | null): PrintedBuyer {
  const a = (order.shippingAddress ?? {}) as Record<string, string | undefined>
  if (issuedAt && issuedAt < REAL_BUYER_SINCE) {
    const countryCode = a.countryCode ?? a.CountryCode ?? a.country_code
    return {
      name: order.customerName, street: a.line1 ?? a.AddressLine1 ?? a.address1 ?? a.street ?? '', postalCode: a.postalCode ?? a.PostalCode ?? a.postal_code ?? '', city: a.city ?? a.City ?? '',
      province: a.state ?? a.stateOrProvince ?? a.StateOrRegion, country: countryCode ?? a.country ?? '', countryCode, email: order.customerEmail,
    }
  }
  const to = shipToOf({ shippingAddress: order.shippingAddress })
  // On eBay the order's name is the nickname; on every other channel it is who paid.
  const person = order.channel !== 'EBAY' && isName(order.customerName) ? order.customerName : isName(to.name) ? to.name! : order.customerName
  return {
    name: (order.fiscalKind === 'B2B' ? to.company : null) ?? person, street: [to.line1, to.line2].filter(Boolean).join(', '), postalCode: to.postalCode ?? '', city: to.city ?? '',
    province: to.state ?? undefined, country: to.countryCode ?? a.country ?? '', countryCode: to.countryCode ?? undefined, email: NOT_THEIRS.test(order.customerEmail) ? '' : order.customerEmail,
  }
}
