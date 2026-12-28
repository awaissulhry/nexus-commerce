import { Prisma } from '@prisma/client'

/**
 * Replenishment — what one piece really costs, in euro cents: every reader of `landedCostPerUnitCents` (order value, cash
 * flow, slow movers, scenarios) adds it up as euro.
 *
 *   1. the real cost of the last order, when a person used it ("Use the new cost" on a purchase order, or a receipt)
 *   2. else the supplier's price in euro + the freight share of the container plan
 *
 * A price in another currency without a stored rate gives null: never dollars added to euros.
 */
export function landedEuroCents(input: { realCents: number | null | undefined; unitCostCents: number | null | undefined; currency: string | null | undefined; /** Units of the currency for one euro. */ perEuro: number | null | undefined; freightEuroCents?: number | null }): number | null {
  if (input.realCents != null && input.realCents > 0) return input.realCents
  if (input.freightEuroCents == null || input.unitCostCents == null) return null
  const euro = (input.currency ?? 'EUR').toUpperCase() === 'EUR'
  if (!euro && !(input.perEuro && input.perEuro > 0)) return null
  return Math.round(euro ? input.unitCostCents : input.unitCostCents / input.perEuro!) + input.freightEuroCents
}

/**
 * The same for a stored suggestion, for sums in SQL: its landed cost (euro), else the supplier's price, turned into euro with
 * the rate the suggestion was made with. NULL when there is no price, or no rate for it: never dollars added to euros.
 */
export const SUGGESTION_EURO_CENTS = Prisma.sql`COALESCE("landedCostPerUnitCents", CASE
  WHEN UPPER(COALESCE("unitCostCurrency", 'EUR')) = 'EUR' THEN "unitCostCents"
  WHEN "fxRateUsed" > 0 THEN ROUND("unitCostCents" / "fxRateUsed")::int END)`

/** One stored suggestion's cost in euro cents, by the same rule; null when it is not known. */
export function suggestionEuroCents(s: { landedCostPerUnitCents: number | null; unitCostCents: number | null; unitCostCurrency: string | null; fxRateUsed: unknown }): number | null {
  return s.landedCostPerUnitCents ?? landedEuroCents({ realCents: null, unitCostCents: s.unitCostCents, currency: s.unitCostCurrency, perEuro: s.fxRateUsed == null ? null : Number(s.fxRateUsed), freightEuroCents: 0 })
}
