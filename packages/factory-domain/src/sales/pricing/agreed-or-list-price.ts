import type { BusinessDate } from '../../core/time'
import { listPriceText, priceFrom, type ChainLevel, type ListPrice } from '../pricelists/pricelists'

/**
 * THE ONE PRICE FUNCTION (owr- order workflow, the rest: plan.md § 1 group 1 "ONE price function, so every screen shows the same
 * price", § 8 risk 3; R3 § 3 B, decisions 1 (a), 2 (a), 4 (a); common rules § 5 "the money wall"). owr-b-2 wrote the stub (name,
 * ask, sources, answer); owr-s4-1 wrote the body. Never a second price source: every reader asks here (the API's
 * A/modules/pricing reads the rows and asks this function).
 *
 * The unit price of a product for a customer:
 *
 *   1. AGREED / OFFER  the customer's agreed price for that product in that leather (R19 a: the key is product + leather), at the
 *                      quantity step that `orderQuantity` reaches — ALL pieces of that product and leather in one order or request,
 *                      summed by the caller with `piecesByKey` — for the year of `day`; a key with no price in that year takes the
 *                      latest EARLIER year that has one (lead 68 answer 6: no cliff on 1 January; no automatic copy). A price of
 *                      the year that the customer has not said yes to does not push out the last one they did (agreedBefore). The step is
 *                      the last whose first quantity is at most the pieces; the first step also holds fewer pieces (the design's
 *                      first step starts at 1, prototype core.js tierOf); the last step is open. A step with no price for the key
 *                      takes the last one agreed for so many pieces, else it is no agreed price (the list then). The factory's OFFER that waits for the customer's yes prices too where
 *                      nothing was agreed before, and says so (S4 lead answer 2; prototype "offered"): source OFFER.
 *   2. LIST            else today's customer price list chain, unchanged (the colourway's own entry, else the style's, else the list
 *                      it falls back to; sales/pricelists priceFrom). Each reader passes the chain it builds TODAY (S4 lead answer
 *                      8): the portal's (portal-ordering catalogue partyListOf, by the assignment of the day) or the orders' (quotes
 *                      list-price chainForQuote, by the company terms).
 *   3. null            neither ("no agreed price yet": a price holder sets it, or types the line's price).
 *
 * No leather chosen (materialValueId null): no agreed price (the agreed price is per leather), the list. An agreed price replaces
 * the base unit price AND the leather option's own price effect (lead 68 answer 7: the leather is in the key); size surcharges,
 * the other options and the minimum quantities stay as the caller adds them today. EUR only (the caller's currency).
 *
 * Pure: the API reads the chain and the customer's agreed prices and steps (only the asking customer's: the brand wall is the
 * reader's — this function never sees another customer's rows) and asks here. Drafts and sent orders read it live; a confirmed
 * line never moves, an invoice never moves (R16 a: the readers' rule, not this function's). Money: Decimal(18,6) text, the list's
 * rounding (listPriceText); the caller shows it only with the price grain.
 */

/** Where a unit price came from. */
export const UNIT_PRICE_SOURCES = ['AGREED', 'OFFER', 'LIST'] as const
export type UnitPriceSource = (typeof UNIT_PRICE_SOURCES)[number]

/** Where the price of a Draft / Sent line comes from (s2-lines-tabs): our price typed by hand on the line (HAND) first, else the above. */
export const REQUEST_PRICE_SOURCES = ['HAND', ...UNIT_PRICE_SOURCES] as const
export type RequestPriceSource = (typeof REQUEST_PRICE_SOURCES)[number]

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

/** owr-s4-1: one quantity step of the customer's year (AgreedPriceStep): every step, also one with no price for this product. */
export interface AgreedStepFact {
  readonly year: number
  /** The step holds from this many pieces up to the next step's first quantity − 1 (the last step: open). */
  readonly fromQuantity: number
}

/** What the price is read from (the API reads both for the customer and the day). */
export interface AgreedOrListPriceSources {
  /** The customer's price list chain on `day` (API sales/pricelists/store priceChainOf): the fallback. */
  readonly listChain: readonly ChainLevel[]
  /** The customer's agreed and offered prices (owr-s4-1 reads them; empty until then). */
  readonly agreed: readonly AgreedPriceFact[]
  /**
   * owr-s4-1: the customer's quantity steps of each year it has prices in — every step, so a step with no price for a product falls
   * back to the list instead of taking a lower step's price. Absent: the steps the facts themselves name (of every product of that
   * year), which is the same when every step has a price.
   */
  readonly steps?: readonly AgreedStepFact[]
}

/** The answer: the unit price and where it came from. */
export interface UnitPrice {
  /** The net unit price, Decimal(18,6) text (the list's rounding). */
  readonly unitPrice: string
  readonly source: UnitPriceSource
  /** A LIST price: the list and version it came from (a quote keeps its version); null for an agreed or offered price. */
  readonly list: ListPrice | null
}

/** An agreed or offered price as `pick` takes it. */
export interface AgreedPick {
  readonly unitPrice: string
  readonly source: 'AGREED' | 'OFFER'
}

/** The year of a business day ("2027-03-01" → 2027). */
export const yearOfDay = (day: BusinessDate): number => Number.parseInt(day.slice(0, 4), 10)

/** The key of an agreed price (R19 a): product + leather; no leather = ''. */
export const priceKeyOf = (styleId: string, materialValueId: string | null): string => `${styleId}|${materialValueId ?? ''}`

/** R19 a: the pieces of ALL lines of one order or request per key (product + leather), summed; a line without pieces adds 0. */
export function piecesByKey(lines: readonly { readonly styleId: string; readonly materialValueId: string | null; readonly pieces: number }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of lines) {
    const key = priceKeyOf(line.styleId, line.materialValueId)
    out.set(key, (out.get(key) ?? 0) + (Number.isFinite(line.pieces) && line.pieces > 0 ? Math.trunc(line.pieces) : 0))
  }
  return out
}

/**
 * The step `pieces` falls in: the last step whose first quantity is at most `pieces` (the last step is open); fewer pieces than the
 * first step's first quantity take the first step (the design's first step starts at 1: prototype tierOf). null without steps.
 */
export function stepOf<Step extends { readonly fromQuantity: number }>(steps: readonly Step[], pieces: number): Step | null {
  const sorted = [...steps].sort((a, b) => a.fromQuantity - b.fromQuantity)
  if (sorted.length === 0) return null
  let found = sorted[0]!
  for (const step of sorted) if (step.fromQuantity <= pieces) found = step
  return found
}

/** The year whose prices hold on a day for one key: the day's year, else the latest earlier year among `years`; null: none. */
export function yearFor(years: Iterable<number>, dayYear: number): number | null {
  let found: number | null = null
  for (const year of years) if (year <= dayYear && (found === null || year > found)) found = year
  return found
}

type PriceKey = Pick<AgreedPriceFact, 'styleId' | 'materialValueId'>
const sameKey = (fact: PriceKey, key: PriceKey): boolean => fact.styleId === key.styleId && fact.materialValueId === key.materialValueId

/** A key's price of one year for so many pieces. Without the year's steps: the steps its facts name (every product of that year). */
function factAt(key: PriceKey, year: number, pieces: number, agreed: readonly AgreedPriceFact[], steps: readonly AgreedStepFact[] | undefined): AgreedPriceFact | null {
  const given = (steps ?? []).filter((step) => step.year === year)
  const yearSteps = given.length > 0 ? given : [...new Set(agreed.filter((fact) => fact.year === year).map((fact) => fact.fromQuantity))].map((fromQuantity) => ({ year, fromQuantity }))
  const step = stepOf(yearSteps, pieces)
  return step === null ? null : (agreed.find((fact) => sameKey(fact, key) && fact.year === year && fact.fromQuantity === step.fromQuantity) ?? null)
}

/** The latest price of a year before `year` that the customer said yes to, for so many pieces; null: never one. */
export function agreedBefore(key: PriceKey, year: number, pieces: number, agreed: readonly AgreedPriceFact[], steps?: readonly AgreedStepFact[]): AgreedPriceFact | null {
  for (const earlier of [...new Set(agreed.filter((fact) => sameKey(fact, key) && fact.year < year).map((fact) => fact.year))].sort((a, b) => b - a)) {
    const fact = factAt(key, earlier, pieces, agreed, steps)
    if (fact?.state === 'AGREED') return fact
  }
  return null
}

/**
 * The agreed (or offered) price that prices `ask`, with its year and step, or null. A new year's price is an offer until the customer says
 * yes: while they have not, the price of an earlier year they did say yes to counts on, also after 1 January; so does the one of a quantity the
 * new year has no price for. An offer prices only what was never agreed.
 */
export function agreedFactOf(ask: Pick<AgreedOrListPriceAsk, 'styleId' | 'materialValueId' | 'orderQuantity' | 'day'>, agreed: readonly AgreedPriceFact[], steps?: readonly AgreedStepFact[]): AgreedPriceFact | null {
  if (ask.materialValueId === null) return null
  const key = { styleId: ask.styleId, materialValueId: ask.materialValueId }
  const year = yearFor(agreed.filter((fact) => sameKey(fact, key)).map((fact) => fact.year), yearOfDay(ask.day))
  if (year === null) return null
  const fact = factAt(key, year, ask.orderQuantity, agreed, steps)
  return fact?.state === 'AGREED' ? fact : (agreedBefore(key, year, ask.orderQuantity, agreed, steps) ?? fact)
}

/** The prices of one key that count on a day, from which quantity up (for a range, a card): each is what `agreedFactOf` answers there. */
export function countingFactsOf(ofKey: readonly AgreedPriceFact[], day: BusinessDate, steps?: readonly AgreedStepFact[]): AgreedPriceFact[] {
  const year = yearFor(ofKey.map((fact) => fact.year), yearOfDay(day))
  const [key] = ofKey
  if (year === null || !key) return []
  const own = new Set(ofKey.filter((fact) => fact.year === year).map((fact) => fact.fromQuantity))
  const quantities = [...new Set([...ofKey.filter((fact) => fact.year <= year).map((fact) => fact.fromQuantity), ...(steps ?? []).filter((step) => step.year === year).map((step) => step.fromQuantity)])].sort((a, b) => a - b)
  const out: AgreedPriceFact[] = []
  for (const fromQuantity of quantities) {
    const fact = agreedFactOf({ styleId: key.styleId, materialValueId: key.materialValueId, orderQuantity: fromQuantity, day }, ofKey, steps)
    const last = out.at(-1)
    if (fact && (own.has(fromQuantity) || last?.unitPrice !== fact.unitPrice || last.state !== fact.state)) out.push({ ...fact, year, fromQuantity })
  }
  return out
}

/** The agreed or offered price of `ask` (see the module comment, 1), or null. */
export function agreedPriceOf(ask: AgreedOrListPriceAsk, agreed: readonly AgreedPriceFact[], steps?: readonly AgreedStepFact[]): AgreedPick | null {
  const fact = agreedFactOf(ask, agreed, steps)
  return fact ? { unitPrice: listPriceText(fact.unitPrice), source: fact.state } : null
}

/** Agreed (or offered) first, the list after it, else null. */
export function pick(agreed: AgreedPick | null, list: ListPrice | null): UnitPrice | null {
  if (agreed) return { unitPrice: agreed.unitPrice, source: agreed.source, list: null }
  return list ? { unitPrice: list.unitPrice, source: 'LIST', list } : null
}

/**
 * The unit price of `ask` from `sources`, or null when nothing prices it ("no agreed price yet": a price holder sets it).
 * The agreed (or offered) price first, today's list chain as the fallback (see the module comment); never a second price source.
 */
export function agreedOrListPrice(ask: AgreedOrListPriceAsk, sources: AgreedOrListPriceSources): UnitPrice | null {
  return pick(agreedPriceOf(ask, sources.agreed, sources.steps), priceFrom(sources.listChain, ask.styleId, ask.colourwayId))
}
