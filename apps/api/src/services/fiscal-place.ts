/**
 * Which orders get an invoice with a number, and whether anybody knows the VAT of an order whose lines have no rate of
 * their own. NEVER a guess: when nobody knows, the draft says so and no number is taken.
 *
 *   FISCAL   an order of the Italian market, or a buyer that somebody marked private or company: an invoice; 22 % when a line
 *            has no rate
 *   EBAY     eBay names no market (every order is stored as EBAY-GLOBAL), so for a buyer that nobody marked the country the
 *            parcel goes to and the country of the business decide. `why` = nobody knows the VAT, and the reason
 *   DRAFT    everything else, as before: "PRO FORMA", without VAT and without a number
 *
 * The address is the one the channel sent: tax values are as of the order (orders/ship-to.ts).
 */
import type { Prisma } from '@prisma/client'
import { businessPlace } from './numbers/period.js'
import { areaName, areaOf, countryName } from './numbers/vat.js'
import { shipToOf } from './orders/ship-to.js'

/** What a query must select beside the VAT rate of the lines (`items.itVatRatePct`, in PAPER_ORDER_SELECT already). */
export const PLACE_SELECT = { channel: true, marketplace: true, fiscalKind: true, shippingAddress: true } satisfies Prisma.OrderSelect
export interface PlaceOrder { channel: string; marketplace: string | null; fiscalKind: string | null; shippingAddress: unknown; items: ReadonlyArray<{ itVatRatePct?: unknown }> }
export interface InvoiceVat { kind: 'FISCAL' | 'EBAY' | 'DRAFT'; /** For the page; null = the VAT is known (or it is a DRAFT). */ why: string | null }

/** Orders whose lines take an Italian VAT rate that a person can set. */
export const takesLineVat = (order: Pick<PlaceOrder, 'channel' | 'marketplace'>): boolean => order.marketplace === 'IT' || order.channel === 'EBAY'

const fiscal = (order: PlaceOrder) => order.marketplace === 'IT' || order.fiscalKind === 'B2B' || order.fiscalKind === 'B2C'

/** `home` = the country of the business (numbers/period.ts businessPlace). Pure. */
export function invoiceVatOf(order: PlaceOrder, home: string): InvoiceVat {
  if (fiscal(order)) return { kind: 'FISCAL', why: null }
  if (order.channel !== 'EBAY') return { kind: 'DRAFT', why: null }
  // A person said the rate of every line: nothing is left to know.
  if (order.items.length > 0 && order.items.every((i) => i.itVatRatePct !== null && i.itVatRatePct !== undefined)) return { kind: 'EBAY', why: null }
  const to = shipToOf({ shippingAddress: order.shippingAddress })
  const country = to.countryCode === 'GB' ? 'UK' : to.countryCode
  const area = areaOf(country, to.postalCode, to.city)
  const reason = !country ? 'eBay did not say to which country this order goes, so nobody knows its VAT.'
    : country !== home ? `This order goes to ${countryName(country)}, and nobody said which VAT counts for it.`
    : home !== 'IT' ? `Nexus knows the VAT of an invoice only for Italy, and your business is in ${countryName(home)}.`
    : area ? `This order goes to ${areaName(country, area)}, a place outside the normal VAT of Italy.` : null
  return { kind: 'EBAY', why: reason && `${reason} Set the VAT of each line in the order first, or ask your accountant.` }
}

/** The same, with the country of this business; it is only asked for when it decides. Not inside a transaction. */
export const invoiceVat = async (order: PlaceOrder): Promise<InvoiceVat> => invoiceVatOf(order, order.channel === 'EBAY' && !fiscal(order) ? (await businessPlace()).country : '')
