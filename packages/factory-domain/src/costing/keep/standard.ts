import { fromMinorUnits, type CurrencyCode } from '../../core/money'
import { decimalText } from '../../product/units/units'

/**
 * owr-s4-5 step 2 (S4; brief owr-s4-server-B.md § 2 = C11; design cost.js:33, 48 "the rough standard of its kind", :85 "Rough
 * standard · in use", :87 "No version is kept yet. The orders count with the rough standard of a <kind>: € x.") — the ONE order of
 * the standard a product counts with, pure:
 *
 *   KEPT   the kept standard cost (the frozen StandardCost in force: price-against-cost/store keptOf), when one is kept;
 *   ROUGH  else the rough standard of its kind: its product type's own `roughStandardCost`, else its parent's (and so on up);
 *   null   else none.
 *
 * The rough standard is typed in minor units (cents) of the company's currency; the answer is a decimal in major units like the
 * kept one. `kind`: the name of the type whose rough standard is in use, else the product's own type, else its product type.
 */

export const STANDARD_FROM = ['KEPT', 'ROUGH'] as const
export type StandardFrom = (typeof STANDARD_FROM)[number]

/** A product type in the chain (the product's own type first, then its parent, and so on up). */
export interface RoughType {
  readonly id: string
  readonly name: string
  readonly roughStandardCost: number | null
}

export interface Standard {
  readonly from: StandardFrom | null
  /** One piece, major units (decimal text); null: none. */
  readonly amount: string | null
  readonly kind: string
  /** ROUGH: the type the rough standard comes from (the product's own, or a parent); else null. */
  readonly fromTypeId: string | null
}

/** The rough standard in use along a chain: the first type (own first) with one typed; null: none. */
export function roughInUse(chain: readonly RoughType[]): RoughType | null {
  return chain.find((type) => type.roughStandardCost !== null) ?? null
}

/** The rough standard of a type in major units (decimal text). */
export const roughAmount = (minor: number, currency: CurrencyCode): string => decimalText(fromMinorUnits(minor, currency).toString())

export function standardFrom(input: { readonly kept: string | null; readonly chain: readonly RoughType[]; readonly currency: CurrencyCode; readonly productType: string }): Standard {
  const rough = roughInUse(input.chain)
  const kind = rough?.name ?? input.chain[0]?.name ?? input.productType.toLowerCase()
  if (input.kept !== null) return { from: 'KEPT', amount: input.kept, kind, fromTypeId: null }
  if (rough !== null && rough.roughStandardCost !== null) return { from: 'ROUGH', amount: roughAmount(rough.roughStandardCost, input.currency), kind, fromTypeId: rough.id }
  return { from: null, amount: null, kind, fromTypeId: null }
}
