/**
 * What a price leaves for the business. ONE sum for the server and the screen, so the number under a typed price is the
 * number the server checks: the price, without VAT, less the channel's fee, the parcel, what buyers get back, and the cost.
 * Whole cents, in the money of the market. The margin is a share of the price WITHOUT VAT, as in Insights › Profit.
 */
export interface PriceParts {
  /** 22 = 22 %. */
  vatPercent: number
  /** The channel's share of the whole price: 0.15 = 15 %. */
  feeShare: number
  /** The fixed part of the fee for one piece (an FBA parcel, Shopify's 30 cents). */
  feeCents: number
  /** What the business pays for one parcel to this market; null = not known (it counts as 0, and the screen says so). */
  shippingCents: number | null
  /** Of 100 € without VAT, how much went back to buyers: 0.03 = 3 %. */
  returnsShare: number
  /** The cost of one piece; null = not known: then nothing is worked out. */
  costCents: number | null
}
export interface PriceKeep {
  priceCents: number
  vatCents: number
  feeCents: number
  shippingCents: number
  returnsCents: number
  costCents: number
  /** Price less every part above: the lines on the screen add up to the cent. */
  keepCents: number
  /** Percent of the price without VAT, one digit after the point. */
  margin: number
}

export function keepOf(priceCents: number, parts: PriceParts): PriceKeep | null {
  if (parts.costCents === null || !(priceCents > 0)) return null
  const net = priceCents / (1 + parts.vatPercent / 100)
  const vatCents = Math.round(priceCents - net)
  const feeCents = Math.round(priceCents * parts.feeShare) + parts.feeCents
  const shippingCents = parts.shippingCents ?? 0
  const returnsCents = Math.round(net * parts.returnsShare)
  const keepCents = priceCents - vatCents - feeCents - shippingCents - returnsCents - parts.costCents
  return { priceCents, vatCents, feeCents, shippingCents, returnsCents, costCents: parts.costCents, keepCents, margin: Math.round((keepCents / (priceCents - vatCents)) * 1000) / 10 }
}

/** The lowest price that still leaves `margin` percent, up to the next 10 cents; null = the cost is not known, or no price is enough. */
export function lowestPriceFor(parts: PriceParts, margin: number): number | null {
  if (parts.costCents === null) return null
  const share = (1 - parts.returnsShare - margin / 100) / (1 + parts.vatPercent / 100) - parts.feeShare
  if (share <= 0) return null
  let price = Math.ceil((parts.costCents + (parts.shippingCents ?? 0) + parts.feeCents) / share / 10) * 10
  // The parts are rounded to cents one by one: a cent can be missing at the edge.
  while ((keepOf(price, parts)?.margin ?? margin) < margin) price += 10
  return price
}

/** Below this the price stands under the worked-out floor; below the second it is "low". */
export const FLOOR_MARGIN = 15
export const LOW_MARGIN = 20
