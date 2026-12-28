/**
 * The floor and the ceiling that a person typed on a product, in a market with other money than the master price.
 *
 * They are typed once, in the money of the master price (euro). In that money they are a wall. In pounds the same floor is another
 * number every day, because the rate moves: so a price under it is ASKED, once, with the number of today, and is written after a
 * yes. Where nobody can be asked (a file, a rule, the repricer) it is not written, and the line says why.
 *
 * One helper for Pricing (`pricing/prices`, `pricing/sales`) and for the price door (`channel-price-write.service.ts`), so both work
 * out the same number and say the same words. The rate is the stored one of the day (`readRates`), also for both.
 * What is already saved is never asked again: a price sent once more, an Undo, and the end of a sale go as they are.
 */
import { masterCurrency } from '../fx-rate.service.js'
import { businessPlace, dayOf } from '../numbers/period.js'
import { readRates } from '../numbers/sales.js'
import type { PriceBounds } from '../price-bounds.service.js'
import { money } from '../pricing/money-words.js'

/** Whole cents; null = nobody typed one. */
export interface TypedLimits { floorCents: number | null; ceilingCents: number | null }

/** The typed limits in the money of one market. `rate`: how much of it one euro (the master's money) is today. */
export const limitsToday = (typed: TypedLimits, rate: number): TypedLimits => ({
  floorCents: typed.floorCents === null ? null : Math.ceil(typed.floorCents * rate - 1e-6),
  ceilingCents: typed.ceilingCents === null ? null : Math.floor(typed.ceilingCents * rate + 1e-6),
})

export const WRITE_IT = 'Write it all the same?'
/** "£40.00 is under your floor of €50.00, that is £42.10 today." null = the price breaks none of the two. */
export function limitWords(cents: number, typed: TypedLimits, today: TypedLimits, currency: string, master: string): string | null {
  const says = (what: string, own: number, here: number) => `${money(cents, currency)} is ${what} of ${money(own, master)}, that is ${money(here, currency)} today.`
  if (typed.floorCents !== null && today.floorCents !== null && cents < today.floorCents) return says('under your floor', typed.floorCents, today.floorCents)
  if (typed.ceilingCents !== null && today.ceilingCents !== null && cents > today.ceilingCents) return says('over your ceiling', typed.ceilingCents, today.ceilingCents)
  return null
}
/** "Nexus knows no rate for SEK today, so it cannot look at the floor of this product, €50.00." */
export function noRateSays(typed: TypedLimits, currency: string, master: string): string {
  const [what, value] = typed.floorCents !== null ? ['floor', typed.floorCents] : ['ceiling', typed.ceilingCents!]
  return `Nexus knows no rate for ${currency} today, so it cannot look at the ${what} of this product, ${money(value, master)}.`
}

/** How much of `currency` one unit of the master's money is on a day; null = no rate was ever stored. */
export function rateOn(perEuro: (currency: string, day: string) => number | null, master: string, currency: string, day: string): number | null {
  const [to, from] = [perEuro(currency, day), perEuro(master, day)]
  return to && from ? to / from : null
}

/** What a price would be asked, for a writer outside Pricing. null = nothing to ask (also in the master's money: there the floor is a wall). */
export type LimitsSay = (price: number, bounds: PriceBounds, currency: string | null) => string | null
/** Reads the rates of today once, for many prices. */
export async function limitsSayToday(now = new Date()): Promise<LimitsSay> {
  const master = masterCurrency()
  const [{ perEuro }, place] = await Promise.all([readRates(), businessPlace()])
  const day = dayOf(now, place.timeZone)
  const cents = (value: number | null) => (value !== null && value > 0 ? Math.round(value * 100) : null)
  return (price, bounds, currency) => {
    const money = currency?.trim().toUpperCase()
    const typed = { floorCents: cents(bounds.minPrice), ceilingCents: cents(bounds.maxPrice) }
    if (!money || money === master || (typed.floorCents === null && typed.ceilingCents === null)) return null
    const rate = rateOn(perEuro, master, money, day)
    return rate === null ? noRateSays(typed, money, master) : limitWords(Math.round(price * 100), typed, limitsToday(typed, rate), money, master)
  }
}
