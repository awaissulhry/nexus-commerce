import type { BusinessDate } from '../../core/time'
import { priceFrom, type ChainLevel, type ListPrice } from '../pricelists/pricelists'

/**
 * THE ONE PRICE FUNCTION (owr- order workflow, the rest: plan.md § 1 group 1 "ONE price function, so every screen shows the same
 * price", § 8 risk 3; R3 § 3 B, decisions 1 (a), 2 (a), 4 (a); common rules § 5 "the money wall").
 *
 *   ┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 *   │ STUB (owr-b-2). owr-s4-1 replaces the body; never a second price source. The name, the ask, the sources and the     │
 *   │ answer below are final: every reader codes against them (S4 swaps the six readers in owr-s4-1).                     │
 *   └──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * The unit price of a product for a customer: the AGREED price first — the customer's agreed price for that product in that
 * leather for the year of `day`, at the quantity step `orderQuantity` reaches (R19 a: all pieces of that product and leather in
 * the order) — else the factory's OFFER not answered yet (S4 lead's answer 2: it prices drafts and SENT lines, marked "offered"),
 * else today's customer price list chain (the fallback: the colourway's own entry, else the style's, else the list it falls back
 * to; sales/pricelists priceFrom). Pure: the API reads the chain (A/modules/sales/pricelists/store priceChainOf) and the
 * customer's agreed prices, and asks here. Drafts and sent orders read it live; a confirmed line never moves, an invoice never
 * moves (R16 a: the reader's rule, not this function's).
 *
 * TODAY (the stub) the body is today's list-price chain, unchanged: `priceFrom(sources.listChain, styleId, colourwayId)`, the
 * same price the portal catalogue and the quote lines read now; `sources.agreed`, `materialValueId` and `orderQuantity` are not
 * read yet. Money: Decimal(18,6) text, the list's rounding; the caller shows it only with the price grain.
 */

/** Where a unit price came from. */
export const UNIT_PRICE_SOURCES = ['AGREED', 'OFFER', 'LIST'] as const
export type UnitPriceSource = (typeof UNIT_PRICE_SOURCES)[number]

/** What is priced. */
export interface AgreedOrListPriceAsk {
  /** The customer (the order's party). */
  readonly partyId: string
  /** The product (a style). */
  readonly styleId: string
  /** The line's colourway: today's list chain prices a style in a colourway. */
  readonly colourwayId: string
  /** The leather picked from the product's material choices (an OptionValue of its MATERIAL group): the agreed price's key; null: none chosen yet. */
  readonly materialValueId: string | null
  /** All pieces of this product and leather in the order (R19 a): it picks the quantity step. A whole number above 0. */
  readonly orderQuantity: number
  /** The day the price holds on (its year picks the year of an agreed price). */
  readonly day: BusinessDate
}

/** One agreed (or offered) price step of the customer (owr-s4-1 maps the AgreedPrice / AgreedPriceStep rows to it). */
export interface AgreedPriceFact {
  readonly styleId: string
  readonly materialValueId: string
  readonly year: number
  /** This unit price holds from this many pieces up (the first step: 1). */
  readonly fromQuantity: number
  /** Decimal(18,6) text. */
  readonly unitPrice: string
  /** AgreedPriceState: the factory offered it, or the customer said yes. */
  readonly state: 'OFFER' | 'AGREED'
}

/** What the price is read from (the API reads both for the customer and the day). */
export interface AgreedOrListPriceSources {
  /** The customer's price list chain on `day` (API sales/pricelists/store priceChainOf): the fallback. */
  readonly listChain: readonly ChainLevel[]
  /** The customer's agreed and offered prices (owr-s4-1 reads them; empty until then). */
  readonly agreed: readonly AgreedPriceFact[]
}

/** The answer: the unit price and where it came from. */
export interface UnitPrice {
  /** The net unit price, Decimal(18,6) text (the list's rounding). */
  readonly unitPrice: string
  readonly source: UnitPriceSource
  /** A LIST price: the list and version it came from (a quote keeps its version); null for an agreed or offered price. */
  readonly list: ListPrice | null
}

/**
 * The unit price of `ask` from `sources`, or null when nothing prices it ("no agreed price yet": a price holder sets it).
 * STUB: today's list chain (see the module comment). owr-s4-1 replaces the body; never a second price source.
 */
export function agreedOrListPrice(ask: AgreedOrListPriceAsk, sources: AgreedOrListPriceSources): UnitPrice | null {
  const list = priceFrom(sources.listChain, ask.styleId, ask.colourwayId)
  return list ? { unitPrice: list.unitPrice, source: 'LIST', list } : null
}
