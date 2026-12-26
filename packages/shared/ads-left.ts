/**
 * ads-left.ts — what is left of the price of one piece before ads: the price, less the tax inside it, the fees of the shop, shipping,
 * returns and what the piece cost us. Pure, for the pages; no engine reads it. What it leaves for ads is said by the formula of
 * the engines (`pieceLimit`), with the tax in the price and without it: a page says both.
 *
 *   · A part nobody knows is null and named in `missing`, never 0.
 *   · Without the price, the tax, the cost or the fees nobody can say what is left. Without shipping or returns it is said, and
 *     `missing` says that they still go off.
 *   · The two shops count the ads against another amount. Amazon counts the sales of the ads without the tax, eBay takes its rate
 *     from the whole price. So the part of a sale that the ads may take is said for each.
 */
import { limitForAds, type SaleMoney, type TaxHeld } from './ads-limit.js'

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
  return {
    priceCents: price, taxCents: price === null || net === null ? null : price - net, netCents: net, feeCents: fee, shippingCents: shipping, returnsCents: returns, costCents: cost, leftCents: left,
    ofNetPct: left === null || net === null ? null : pct(left, net), ofPricePct: left === null || price === null ? null : pct(left, price),
    missing: [...(price === null ? ['price' as const] : []), ...(known === null ? ['tax' as const] : []), ...(cost === null ? ['cost' as const] : []), ...(fee === null ? ['fee' as const] : []), ...(shipping === null ? ['shipping' as const] : []), ...(returns === null ? ['returns' as const] : [])],
  }
}
/** `today`: the tax is left in the price, as it always was. `without_tax`: it is taken off. */
export type AdsLimitInForce = 'today' | 'without_tax'
/** What a sale leaves for ads, percent: with the tax left in the price, and without it, as the shop counts the sales of its ads. */
export interface AdsPieceLimit { todayPct: number | null; withoutTaxPct: number | null; /** Which of the two the engines use, and why it is still the first. */ inForce: AdsLimitInForce; held: TaxHeld | null }
/** How a shop counts the sales of its ads, and whether the tax is taken out there. */
export type AdsPieceHow = Pick<SaleMoney, 'shop' | 'counts' | 'taxOnFees' | 'on'>
/** Both numbers of this piece, by the formula of the engines (ads-limit.ts). Without a price, a cost or a fee there is none. */
export function pieceLimit(p: Pick<AdsPiece, 'priceCents' | 'taxCents' | 'costCents' | 'feeCents' | 'shippingCents' | 'returnsCents'>, how: AdsPieceHow): AdsPieceLimit {
  const l = p.priceCents === null || p.costCents === null || p.feeCents === null ? null : limitForAds({ ...how, grossCents: p.priceCents, taxCents: p.taxCents, costsCents: p.costCents + p.feeCents + (p.shippingCents ?? 0) + (p.returnsCents ?? 0) })
  const of = (x: number) => Math.round(x * 1000) / 10
  return l ? { todayPct: of(l.today), withoutTaxPct: l.withoutTax === null ? null : of(l.withoutTax), inForce: l.held ? 'today' : 'without_tax', held: l.held } : { todayPct: null, withoutTaxPct: null, inForce: 'today', held: 'no_rate' }
}
