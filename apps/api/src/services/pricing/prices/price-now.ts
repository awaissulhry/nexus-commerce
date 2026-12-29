/**
 * Which price counts, and why. The first that is there wins, and the order never changes:
 *
 *   1. SALE     a sale that runs today (its days in the time of the market)
 *   2. OWN      the listing's own price; AUTO when it came from a suggestion a person said yes to
 *   3. RULE     the master price and so many percent;  AMAZON: "Match Amazon", the price the listing holds
 *   4. MASTER   the master price
 *
 * A listing that follows the master in a market with other money keeps the price it holds: 20 € is never sent as 20 £, and
 * Nexus does not convert. For a person that is an own price too, so it is called OWN (`keeps`).
 * The numbers are the ones the price door sends (`listingSendPrice`). Pure.
 */
import { listingSendPrice, type SendPriceListing } from '../../pim/follower-price.js'

export type Why = 'SALE' | 'OWN' | 'AUTO' | 'RULE' | 'AMAZON' | 'MASTER' | 'NONE'
export const cents = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

export interface NormalPrice { priceCents: number | null; why: Exclude<Why, 'SALE'>; percent?: number; keeps?: true; words?: string }

/** The price without a sale. `autoCents`: the last price a person took from a suggestion for this listing. */
export function normalPrice(l: SendPriceListing, ctx: { master: unknown; currency: string | null; masterCurrency: string; autoCents?: number | null }): NormalPrice {
  const send = listingSendPrice(l, { masterPrice: ctx.master, marketCurrency: ctx.currency, masterCurrency: ctx.masterCurrency })
  const priceCents = cents(send.price)
  if (priceCents === null || priceCents <= 0) return { priceCents: null, why: 'NONE', words: send.price === null ? send.reason : 'The price is 0.' }
  if (l.followMasterPrice === false) return { priceCents, why: ctx.autoCents === priceCents ? 'AUTO' : 'OWN' }
  if (l.pricingRule === 'MATCH_AMAZON') return { priceCents, why: 'AMAZON' }
  if (ctx.currency !== ctx.masterCurrency || cents(ctx.master) === null) return { priceCents, why: 'OWN', keeps: true }
  const percent = l.pricingRule === 'PERCENT_OF_MASTER' ? Number(l.priceAdjustmentPercent ?? 0) : 0
  return percent ? { priceCents, why: 'RULE', percent } : { priceCents, why: 'MASTER' }
}
