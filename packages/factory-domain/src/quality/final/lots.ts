import type { ScanRefusal } from '../../production/scans/rules'

/** A basket that an inspection of a lot looks at, as it is kept when the inspection is opened: with the garments it held then, and when that was. */
export interface LotBasket {
  readonly bundleId: string
  readonly garments: number
  readonly at: string
}

/** The baskets a stored inspection names (Inspection.lotBaskets); none: opened before they were kept, by a rule, or for less than what waited. */
export const lotBasketsOf = (value: unknown): readonly LotBasket[] =>
  Array.isArray(value) ? value.filter((entry): entry is LotBasket => entry !== null && typeof entry === 'object' && typeof (entry as LotBasket).bundleId === 'string' && typeof (entry as LotBasket).garments === 'number' && typeof (entry as LotBasket).at === 'string') : []

type AtQuality = { readonly bundleId: string; readonly garments: number }
export type LotChoice<Basket> = { readonly ok: true; readonly baskets: readonly Basket[] } | { readonly ok: false; readonly why: 'NOT_HERE' | 'MORE_THAN_LOT' | 'LESS_THAN_LOT' }

/**
 * Which baskets a lot is, when the inspection is opened. The inspector names them (`named`): each one waits at the quality step now, and together
 * they are the lot, no more and no less (with `past`, at most). Nobody named any: they are all that waits, when the lot is as many as that (with `past`, the garments that had gone
 * on unchecked before); a smaller lot names none, for nobody said which of them somebody looks at.
 */
export function basketsOfLot<Basket extends AtQuality>(input: { readonly lotSize: number; readonly past: number; readonly waiting: readonly Basket[]; readonly named?: readonly string[] | undefined }): LotChoice<Basket> {
  const garments = (baskets: readonly Basket[]) => baskets.reduce((sum, basket) => sum + basket.garments, 0)
  if (input.named === undefined) return { ok: true, baskets: input.past + garments(input.waiting) <= input.lotSize ? input.waiting : [] }
  const chosen = input.waiting.filter((basket) => input.named!.includes(basket.bundleId))
  if (chosen.length !== new Set(input.named).size) return { ok: false, why: 'NOT_HERE' }
  if (garments(chosen) > input.lotSize) return { ok: false, why: 'MORE_THAN_LOT' }
  // A lot larger than its baskets would release garments that nobody looked at.
  return garments(chosen) + input.past < input.lotSize ? { ok: false, why: 'LESS_THAN_LOT' } : { ok: true, baskets: chosen }
}

/**
 * Is this basket, as it stands now, one that the inspection looked at? It names it, with as many garments or more, and the basket did not go back to be
 * mended since (`since`): what came later into it, or was changed in it, nobody saw.
 */
export const lookedAt = (lot: readonly LotBasket[], basket: AtQuality & { readonly since: Date | null }): boolean =>
  lot.some((entry) => entry.bundleId === basket.bundleId && basket.garments <= entry.garments && (basket.since === null || Date.parse(entry.at) > basket.since.getTime()))

/**
 * What became of the baskets of one colour and size that a passed inspection looked at (the oldest first): RELEASED; AGAIN, their release was taken back, so
 * somebody looks at them again; RELEASE, still to come. A release names no basket, only how many: the number is taken off the baskets that came first.
 */
export function afterPass(baskets: readonly AtQuality[], sums: { readonly released: number; readonly takenBack: number }): Map<string, 'RELEASED' | 'AGAIN' | 'RELEASE'> {
  let gone = sums.released - sums.takenBack
  let back = sums.takenBack
  return new Map(
    baskets.map((basket) => {
      if (gone >= basket.garments) {
        gone -= basket.garments
        return [basket.bundleId, 'RELEASED'] as const
      }
      gone = 0
      if (back <= 0) return [basket.bundleId, 'RELEASE'] as const
      back -= basket.garments
      return [basket.bundleId, 'AGAIN'] as const
    }),
  )
}

const refused = (code: ScanRefusal['code'], message: string, fix: string): ScanRefusal => ({ code, message, fix, final: false })

/** Done at the quality step of a product with a final inspection, before that inspection passed. */
export const waitsForInspectionRefusal = (basket: string): ScanRefusal => refused('WAITS_INSPECTION', `Basket ${basket} waits for the final inspection of its order.`, 'Open Final inspection: when it passes, the basket goes on by itself.')

/** Packing a basket whose quality step nobody did. */
export const notCheckedRefusal = (basket: string): ScanRefusal => refused('NOT_CHECKED', `Basket ${basket} is not checked yet: its product has a final inspection.`, 'Bring it back to Quality. It is packed after the inspection passed.')
