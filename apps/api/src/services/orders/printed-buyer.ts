/**
 * The buyer as a paper for the tax office prints them: invoice, credit note and both XML.
 *
 * Until 25 December 2026 a paper took `Order.customerName` for the name and knew only some spellings of a street. On an eBay
 * order that name is the buyer's NICKNAME, the street stands under `addressLine1`, and the mail address is one Nexus made up
 * (`…@buyer.ebay.invalid`): the paper said the nickname, no street, and that address. The packing slip was right (ship-to.ts).
 *
 * Now the paper reads the channel's own address in every spelling (`shipToOf`, without the address a person changed for the
 * parcel: tax values are as of the order). A name nobody knows stays what it was, for example "Amazon customer".
 */
import { shipToOf } from './ship-to.js'

/**
 * A paper is worked out again at each download, and a number keeps no name. A paper numbered before this moment still prints
 * what it went out with; whether it may change is for the accountant to say, not for Nexus. (As LINE_WORTH_SINCE, line-worth.ts.)
 */
export const REAL_BUYER_SINCE = new Date('2026-12-26T17:30:00.000Z')

export interface PrintedOrder { channel: string; fiscalKind?: string | null; customerName: string; customerEmail: string; shippingAddress: unknown }
export interface PrintedBuyer { name: string; street: string; postalCode: string; city: string; country: string; email: string; /** The same in the electronic invoice. */ xml: XmlBuyer }
/** `province` null = the element is left out. */
export interface XmlBuyer { name: string; street: string; postalCode: string; city: string; province: string | null; country: string }

/** A mail address is no name, and neither is what Nexus writes when the channel sent none. */
const isName = (name: string | null): boolean => !!name && !name.includes('@') && !/^(amazon customer|ebay buyer|etsy buyer|shopify customer)$/i.test(name.trim())
/** Addresses Nexus made up, and the ones a channel lends for a chat. */
const NOT_THEIRS = /@([\w-]+\.)*(marketplace\.amazon|members\.ebay)\.|\.invalid$/i

/**
 * The tax office refuses the whole file when one of these is longer: name 80, street and town 60. The street is the first line,
 * with the second one when both fit (the printed page has both). A postcode is 5 digits, or zeros; a province is two letters
 * and only in Italy ("Napoli" is none, so it is left out).
 */
function inXml(buyer: Omit<PrintedBuyer, 'xml'>, line1: string, state: string | null, country: string | null): XmlBuyer {
  const cut = (words: string, most: number) => words.slice(0, most).trim()
  const province = (state ?? '').trim().toUpperCase()
  return {
    name: cut(buyer.name, 80), street: cut(buyer.street.length <= 60 ? buyer.street : line1, 60) || 'N/A', postalCode: /^\d{5}$/.test(buyer.postalCode) ? buyer.postalCode : '00000', city: cut(buyer.city, 60) || 'N/A',
    province: (country ?? 'IT') === 'IT' && /^[A-Z]{2}$/.test(province) ? province : null, country: country ?? 'IT',
  }
}

/** `issuedAt`: when the paper got its number; null = it has none (a pro forma). */
export function printedBuyer(order: PrintedOrder, issuedAt: Date | null): PrintedBuyer {
  const a = (order.shippingAddress ?? {}) as Record<string, string | undefined>
  if (issuedAt && issuedAt < REAL_BUYER_SINCE) {
    const countryCode = a.countryCode ?? a.CountryCode ?? a.country_code
    const was = { name: order.customerName, street: a.line1 ?? a.AddressLine1 ?? a.address1 ?? a.street ?? '', postalCode: a.postalCode ?? a.PostalCode ?? a.postal_code ?? '', city: a.city ?? a.City ?? '', country: countryCode ?? a.country ?? '', email: order.customerEmail }
    return { ...was, xml: { name: was.name, street: was.street || 'N/A', postalCode: was.postalCode || '00000', city: was.city || 'N/A', province: a.state ?? a.stateOrProvince ?? a.StateOrRegion ?? 'XX', country: countryCode ?? 'IT' } }
  }
  const to = shipToOf({ shippingAddress: order.shippingAddress })
  // On eBay the order's name is the nickname; on every other channel it is who paid.
  const person = order.channel !== 'EBAY' && isName(order.customerName) ? order.customerName : isName(to.name) ? to.name! : order.customerName
  const buyer = {
    name: (order.fiscalKind === 'B2B' ? to.company : null) ?? person, street: [to.line1, to.line2].filter(Boolean).join(', '), postalCode: to.postalCode ?? '', city: to.city ?? '',
    country: to.countryCode ?? a.country ?? '', email: NOT_THEIRS.test(order.customerEmail) ? '' : order.customerEmail,
  }
  return { ...buyer, xml: inXml(buyer, to.line1 ?? '', to.state, to.countryCode) }
}
