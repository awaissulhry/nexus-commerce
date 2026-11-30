import type { Grains } from '../../model'
import type { BySizeView, ComponentsView } from '../versions/api'
import type { CostSheetAbilities, Phrase } from '../versions/model'
import { cents, costOfOne, type Words } from '../now/model'

/**
 * Style › Cost › Cost by size: the suggested size surcharge for big sizes (B-W2b-430 on B-W2b-420's by-size read; design
 * products.styles style.cost.bysize "Suggested size surcharge for big sizes (W2b)"; FIN-016), pure: one row per size of the
 * version (its cost, how far above the base size, the price surcharge that keeps the target margin, the style's own
 * surcharge now) and why "Use this surcharge" waits (sales' route: pricelists.manage and the price grain; a suggestion needs
 * the version's target margin; the same amount already set changes nothing).
 */

export interface SizeRow {
  readonly size: string
  readonly base: boolean
  readonly total: string | null
  readonly complete: boolean
  readonly extraCost: string | null
  readonly extraPct: string | null
  /** null: no suggestion for this size (not big enough, or no target margin). */
  readonly suggested: string | null
  readonly suggestedFor: boolean
  readonly current: { readonly amount: string | null; readonly currency: string | null; readonly pct: string | null } | null
}

export function sizeRowsOf(view: BySizeView): SizeRow[] {
  return view.sizes.map((size) => {
    const split = view.split.find((cell) => cell.size === size)
    const surcharge = view.surcharges.find((entry) => entry.size === size)
    return {
      size,
      base: size === view.baseSize,
      total: split?.total ?? null,
      complete: split?.complete ?? false,
      extraCost: surcharge?.extraCost ?? null,
      extraPct: surcharge?.extraPct ?? null,
      suggested: surcharge?.priceSurcharge ?? null,
      suggestedFor: !!surcharge,
      current: surcharge?.current ? { amount: surcharge.current.amount ?? null, currency: surcharge.current.currency, pct: surcharge.current.pct ?? null } : null,
    }
  })
}

/** Why "Use this surcharge" waits for a size, or null. */
export function surchargeHeld(row: SizeRow, can: CostSheetAbilities, grains: Grains, currency: string, busy: boolean): Phrase | null {
  if (!can.surcharge) return { key: 'bysize.heldRight' }
  if (!grains.price) return { key: 'bysize.heldGrain' }
  if (!row.suggested) return { key: 'bysize.heldNoTarget' }
  if (row.current?.amount && row.current.currency === currency && Number(row.current.amount) === Number(row.suggested)) return { key: 'bysize.heldSame' }
  if (busy) return { key: 'verHeld.busy' }
  return null
}

// ---- owr-s4-15c (look round 3 SP-15 e; prototype js/cost.js:50, :73-76 "By size") -------------------------------------------------

/**
 * The design's "By size" card, from the LIVE cost (the revision's components, the same read as "Cost of one piece, now"): a product is
 * sized when it has more than one size and a line that differs by size (prototype `sized`: a material line with "Each size up"). One
 * row per size: its materials, its cost now, against the base size (+ more · − less · — the same); the answer names the first size
 * that costs at least € 1 (and 2 %) more than the base size (cost.js:73 `big`), else none is far from it. A size that misses an input
 * has no cost now ("not known"), never a 0. null: not sized (no card; the page puts What if beside the rates, cost.js:91).
 */
export interface SizeCostRow {
  readonly size: string
  readonly base: boolean
  /** The materials of one piece in the size, two decimals. */
  readonly materials: string
  /** The cost of one piece in the size; null while an input is missing. */
  readonly total: string | null
  /** total − the base size's total, two decimals; null when one of them is not known. */
  readonly against: string | null
}

export interface SizeCosts {
  readonly base: string
  readonly rows: readonly SizeCostRow[]
  readonly answer: Words
}

/** `money` writes the answer's amount (the page's language and currency). */
export function sizeCostsOf(view: Pick<ComponentsView, 'sizes' | 'lines' | 'split'>, baseSize: string | null, money: (amount: string) => string = (amount) => amount): SizeCosts | null {
  if (view.sizes.length < 2 || !view.lines.some((line) => line.size !== null)) return null
  const base = baseSize && view.sizes.includes(baseSize) ? baseSize : view.sizes[0]!
  const baseTotal = costOfOne(view, base)?.total ?? null
  const rows = view.sizes.map((size): SizeCostRow => {
    const cost = costOfOne(view, size)
    const total = cost?.total ?? null
    return {
      size,
      base: size === base,
      materials: cost?.parts.find((part) => part.part === 'materials')?.amount ?? '0.00',
      total,
      against: total !== null && baseTotal !== null ? cents(Number(total) - Number(baseTotal)) : null,
    }
  })
  if (baseTotal === null) return { base, rows, answer: { key: 'size.baseUnknown' } }
  const big = rows.find((row) => row.against !== null && Number(row.against) >= Math.max(1, Number(baseTotal) * 0.02))
  return { base, rows, answer: big ? { key: 'size.answer', params: { size: big.size, amount: money(big.against!) } } : { key: 'size.near' } }
}
