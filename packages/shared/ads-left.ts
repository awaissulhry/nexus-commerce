/**
 * ads-left.ts — what is left of the price of one piece before ads: the price, less the tax inside it, the fees of the shop, shipping,
 * returns and what the piece cost us. Pure, for the pages; no engine reads it. The engines still use a number that leaves the tax in
 * the price: a page that shows this one says both.
 *
 *   · A part nobody knows is null and named in `missing`, never 0.
 *   · Without the price, the tax, the cost or the fees nobody can say what is left. Without shipping or returns it is said, and
 *     `missing` says that they still go off.
 *   · The two shops count the ads against another amount. Amazon counts the sales of the ads without the tax, eBay takes its rate
 *     from the whole price. So the part of a sale that the ads may take is said for each.
 */
import { limitForAds, type TaxedShop } from './ads-limit.js'

export interface AdsPieceIn {
  priceCents: number | null
  /** Percent of tax of the market; null: not known. */
  taxPct: number | null
  /** The buyer sees the price with the tax in it. */
  taxInside: boolean
  costCents: number | null
  feeCents: number | null
  shippingCents: number | null
  returnsCents: number | null
}
export type AdsPiecePart = 'price' | 'tax' | 'cost' | 'fee' | 'shipping' | 'returns'
export interface AdsPiece extends Omit<AdsPieceIn, 'taxPct' | 'taxInside'> {
  taxCents: number | null
  /** The price without the tax. */
  netCents: number | null
  leftCents: number | null
  /** Amazon: percent of the sales of the ads (without tax) that the ads may cost before the piece loses money. */
  ofNetPct: number | null
  /** eBay: percent of the whole price that the rate may be. */
  ofPricePct: number | null
  missing: AdsPiecePart[]
}
const positive = (n: number | null): number | null => (n !== null && Number.isFinite(n) && n >= 0 ? n : null)
/** `n` of 100 parts, one digit after the comma. A piece that loses money before any ad may cost 0. */
const pct = (left: number, of: number): number | null => (of > 0 ? Math.max(0, Math.round((left / of) * 1000) / 10) : null)

export function adsPiece(p: AdsPieceIn): AdsPiece {
  const price = p.priceCents !== null && p.priceCents > 0 ? p.priceCents : null, rate = p.taxInside ? positive(p.taxPct) : 0
  // "0%" in a market whose prices have the tax inside is a rate nobody filled in.
  const known = p.taxInside ? (rate ? rate : null) : 0, net = price === null || known === null ? null : Math.round(price / (1 + known / 100)), cost = p.costCents !== null && p.costCents > 0 ? p.costCents : null
  const fee = positive(p.feeCents), shipping = positive(p.shippingCents), returns = p.returnsCents !== null && p.returnsCents > 0 ? p.returnsCents : null
  const left = net === null || cost === null || fee === null ? null : net - fee - cost - (shipping ?? 0) - (returns ?? 0)
  // The formula of the limit (ads-limit.ts), as every page that offers a goal: what is left, against what the shop counts.
  const leaves = (shop: TaxedShop): number | null => { const l = left === null || price === null || net === null ? null : limitForAds({ shop, grossCents: price, costsCents: net - left, taxCents: price - net, on: false }); return l?.withoutTax == null ? null : Math.round(l.withoutTax * 1000) / 10 }
  return {
    priceCents: price, taxCents: price === null || net === null ? null : price - net, netCents: net, feeCents: fee, shippingCents: shipping, returnsCents: returns, costCents: cost, leftCents: left,
    ofNetPct: leaves('AMAZON'), ofPricePct: leaves('EBAY'),
    missing: [...(price === null ? ['price' as const] : []), ...(known === null ? ['tax' as const] : []), ...(cost === null ? ['cost' as const] : []), ...(fee === null ? ['fee' as const] : []), ...(shipping === null ? ['shipping' as const] : []), ...(returns === null ? ['returns' as const] : [])],
  }
}
/** What the engines take today: the same piece, with the tax left in the price. For the sentence "Nexus works with … today". */
export function adsPieceToday(p: AdsPieceIn): number | null {
  const x = adsPiece({ ...p, taxInside: false, taxPct: null })
  return x.leftCents === null || x.priceCents === null ? null : pct(x.leftCents, x.priceCents)
}
