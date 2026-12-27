/**
 * Which orders get an invoice with a number, and whether anybody knows the VAT of an order whose lines have no rate of
 * their own. NEVER a guess: when nobody knows, the draft says so and no number is taken.
 *
 *   FISCAL   an order of the Italian market, or a buyer that somebody marked private or company: an invoice; 22 % when a line
 *            has no rate. Until 27 December 2026 also when the parcel went to another country: a mark says who buys, not which VAT,
 *            and the Tax page counted the same sale without VAT. Now `why` asks here too (also for Livigno and Campione). When no
 *            country is known it stays as it always was, and so does a paper that has its number (fiscal-pdf.service.ts)
 *   BY_COUNTRY   the channel names no market (eBay always, the shop, Etsy, an order typed in): for a buyer that nobody marked
 *            the country the parcel goes to and the country of the business decide. `why` = nobody knows the VAT, and the reason
 *   DRAFT    everything else, as before: a foreign market, most of all Amazon's
 *
 * The address is the one the channel sent: tax values are as of the order (orders/ship-to.ts).
 */
import { channelLabel } from '@nexus/shared/channel-label'
import type { Prisma } from '@prisma/client'
import { businessPlace } from './numbers/period.js'
import { areaName, areaOf, countryName } from './numbers/vat.js'
import { shipToOf } from './orders/ship-to.js'

/** What a query must select beside the VAT rate of the lines (`items.itVatRatePct`, in PAPER_ORDER_SELECT already). */
export const PLACE_SELECT = { channel: true, marketplace: true, fiscalKind: true, shippingAddress: true } satisfies Prisma.OrderSelect
export interface PlaceOrder { channel: string; marketplace: string | null; fiscalKind: string | null; shippingAddress: unknown; items: ReadonlyArray<{ itVatRatePct?: unknown }> }
export interface InvoiceVat { kind: 'FISCAL' | 'BY_COUNTRY' | 'DRAFT'; /** For the page; null = the VAT is known (or it is a DRAFT). */ why: string | null }

/** The channel says no market: eBay never does (EBAY-GLOBAL), the others hold nothing, or a word like GLOBAL. Amazon always has one. */
const withoutMarket = ({ channel, marketplace }: Pick<PlaceOrder, 'channel' | 'marketplace'>): boolean => channel === 'EBAY' || (channel !== 'AMAZON' && !/^[A-Z]{2}$/i.test(marketplace ?? ''))
const fiscal = (order: Pick<PlaceOrder, 'marketplace' | 'fiscalKind'>) => order.marketplace === 'IT' || order.fiscalKind === 'B2B' || order.fiscalKind === 'B2C'
/** Orders whose lines take an Italian VAT rate that a person can set: all that can have an invoice, so whoever is asked can answer. */
export const takesLineVat = (order: Pick<PlaceOrder, 'channel' | 'marketplace' | 'fiscalKind'>): boolean => fiscal(order) || withoutMarket(order)

/** `home` = the country of the business (numbers/period.ts businessPlace). Pure. */
export function invoiceVatOf(order: PlaceOrder, home: string): InvoiceVat {
  const always = fiscal(order)
  if (!always && !withoutMarket(order)) return { kind: 'DRAFT', why: null }
  const kind = always ? 'FISCAL' : 'BY_COUNTRY'
  // A person said the rate of every line: nothing is left to know.
  if (order.items.length > 0 && order.items.every((i) => i.itVatRatePct !== null && i.itVatRatePct !== undefined)) return { kind, why: null }
  const to = shipToOf({ shippingAddress: order.shippingAddress })
  const country = to.countryCode === 'GB' ? 'UK' : to.countryCode
  const area = areaOf(country, to.postalCode, to.city)
  if (always && (!country || (country === home && home !== 'IT'))) return { kind, why: null }
  const reason = !country ? `${order.channel === 'MANUAL' ? 'Nobody wrote' : `${channelLabel(order.channel)} did not say`} to which country this order goes, so nobody knows its VAT.`
    : country !== home ? `This order goes to ${countryName(country)}, and nobody said which VAT counts for it.`
    : home !== 'IT' ? `Nexus knows the VAT of an invoice only for Italy, and your business is in ${countryName(home)}.`
    : area ? `This order goes to ${areaName(country, area)}, a place outside the normal VAT of Italy.` : null
  return { kind, why: reason && `${reason} Set the VAT of each line in the order first, or ask your accountant.` }
}

/** The same, with the country of this business; it is only asked for when it decides. Not inside a transaction. */
export const invoiceVat = async (order: PlaceOrder): Promise<InvoiceVat> => invoiceVatOf(order, withoutMarket(order) || fiscal(order) ? (await businessPlace()).country : '')
