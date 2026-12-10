/**
 * The address an order ships to: the operator's Nexus-only override (`Order.shippingAddressOverride`) when one is set,
 * else the address the channel sent (`Order.shippingAddress`). Every shipping reader takes it from here — label
 * purchase (Sendcloud, Buy Shipping), rate shop, shipping rules, warehouse routing, customs and the packing slip — so
 * an edit reaches all of them at once. Invoices and FatturaPA keep reading `shippingAddress` (fiscal values are
 * "as of the order").
 *
 * The channel address arrives in each channel's own spelling; this reads all of them:
 *   - Amazon:  AddressLine1/2, City, PostalCode, StateOrRegion, CountryCode, Phone
 *   - eBay:    addressLine1/2, city, stateOrProvince, postalCode, countryCode (fullName)
 *   - Etsy:    street, street2, city, state, postalCode, country (ISO-2)
 *   - Shopify (also the own shop): address1/2, city, province / province_code, zip, country (the full name),
 *     country_code, phone, company
 * The override is stored in the eBay-style keys (`ShipToOverride`). The recipient name is the override's `name`,
 * else the channel ship-to's own name (eBay `fullName`, Shopify / Etsy `name`, Amazon `Name`, or Shopify
 * `first_name` + `last_name`), else `Order.customerName`. `customerName` is not the recipient on every channel: on
 * eBay it is the buyer's username, on Shopify the payer (or the e-mail on a guest order).
 */

/** What the operator types; stored as-is in `Order.shippingAddressOverride`. */
export interface ShipToOverride {
  name: string
  company?: string | null
  addressLine1: string
  addressLine2?: string | null
  city: string
  stateOrProvince?: string | null
  postalCode: string
  countryCode: string
  phone?: string | null
}

export interface ShipTo {
  name: string | null
  company: string | null
  line1: string | null
  line2: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  /** ISO-2, upper case; null when the channel sent none (or only a full country name we cannot map). */
  countryCode: string | null
  phone: string | null
  /** True when the address is the operator's override, not the channel's. */
  edited: boolean
}

export interface ShipToSource {
  customerName?: string | null
  shippingAddress?: unknown
  shippingAddressOverride?: unknown
}

const text = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const trimmed = String(value).trim()
  return trimmed ? trimmed : null
}

const first = (a: Record<string, unknown>, keys: string[]): string | null => {
  for (const key of keys) {
    const value = text(a[key])
    if (value) return value
  }
  return null
}

const ISO2 = /^[A-Za-z]{2}$/

function countryOf(a: Record<string, unknown>): string | null {
  const code = first(a, ['countryCode', 'CountryCode', 'country_code'])
  if (code && ISO2.test(code)) return code.toUpperCase()
  // Etsy stores the ISO code under `country`; Shopify stores the full name there ("Italy"), which is not a code.
  const country = first(a, ['country', 'Country'])
  if (country && ISO2.test(country)) return country.toUpperCase()
  return null
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/** The recipient name the channel put on its ship-to address, when it sent one. */
function shipToNameOf(a: Record<string, unknown>): string | null {
  const name = first(a, ['fullName', 'name', 'Name'])
  if (name) return name
  const parts = [text(a.first_name), text(a.last_name)].filter((p): p is string => !!p)
  return parts.length ? parts.join(' ') : null
}

/** True when the order has an operator override (a non-empty JSON object). */
export function hasShipToOverride(order: ShipToSource): boolean {
  const o = asRecord(order.shippingAddressOverride)
  return !!o && Object.keys(o).length > 0
}

/** The effective ship-to address of an order: override ?? channel address, in one normalised shape. */
export function shipToOf(order: ShipToSource): ShipTo {
  const edited = hasShipToOverride(order)
  const a = (edited ? asRecord(order.shippingAddressOverride) : asRecord(order.shippingAddress)) ?? {}
  return {
    name: (edited ? text(a.name) : shipToNameOf(a)) ?? text(order.customerName),
    company: first(a, ['company', 'Company', 'companyName']),
    line1: first(a, ['addressLine1', 'AddressLine1', 'address1', 'street', 'line1']),
    line2: first(a, ['addressLine2', 'AddressLine2', 'address2', 'street2', 'line2']),
    city: first(a, ['city', 'City']),
    state: first(a, ['stateOrProvince', 'StateOrRegion', 'province_code', 'province', 'state']),
    postalCode: first(a, ['postalCode', 'PostalCode', 'zip', 'postal_code']),
    countryCode: countryOf(a),
    phone: first(a, ['phone', 'Phone', 'telephone']),
    edited,
  }
}

/** The ship-to country (ISO-2) of an order, for rules, routing and rates. */
export function shipToCountryOf(order: ShipToSource): string | null {
  return shipToOf(order).countryCode
}

/** The flat shape `validateAddress` checks. */
export function shipToAddressInput(shipTo: ShipTo, email?: string | null) {
  return {
    name: shipTo.name,
    address: shipTo.line1,
    address2: shipTo.line2,
    city: shipTo.city,
    postalCode: shipTo.postalCode,
    country: shipTo.countryCode,
    state: shipTo.state,
    phone: shipTo.phone,
    email: email ?? null,
  }
}
