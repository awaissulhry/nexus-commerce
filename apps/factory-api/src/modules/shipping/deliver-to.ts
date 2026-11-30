/**
 * "Deliver directly" on the shipping side (owr-s3-1, step 5; design § 5h, walk 32): the brand's delivery copy of one order
 * (OrderDeliverTo: name, street lines, postcode, city, country, phone — read by modules/brand-book/orders openDeliveryOfOrder) as the
 * ship-to snapshot a shipment keeps (SalesOrder.shipTo's shape: name, line1, line2, postalCode, city, country, phone; empty parts
 * left out). The street lines split at the first line break. A two-letter country is taken as its ISO code (upper case); any other
 * country stays as the brand typed it (the book's address has a free country cell).
 */
export interface DeliveryCopy {
  readonly name: string
  readonly lines: string
  readonly postcode: string | null
  readonly city: string
  readonly country: string | null
  readonly phone: string | null
}

export function shipToOfDelivery(copy: DeliveryCopy): Record<string, string> {
  const [line1, ...rest] = copy.lines.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const country = copy.country?.trim() ?? ''
  const fields: Record<string, string | null | undefined> = {
    name: copy.name.trim(),
    line1,
    line2: rest.join(', '),
    postalCode: copy.postcode?.trim(),
    city: copy.city.trim(),
    country: /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : country,
    phone: copy.phone?.trim(),
  }
  return Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''))
}
