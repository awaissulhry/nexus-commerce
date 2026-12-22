import type { ScanRefusal } from '../../production/scans/rules'

/**
 * A lot is a number of garments of a work order that one inspection looked at (it names no basket). Whether a basket at the quality step is one of
 * them: the passed lots together hold the garments that went on already (`others`) and this basket's; and a basket that came back to be mended
 * needs an inspection signed since (`since`): the one before spoke of what its garments were then.
 */
export function lotCovers(input: { readonly lots: readonly { readonly lotSize: number; readonly decidedAt: Date | null }[]; readonly since: Date | null; readonly others: number; readonly garments: number }): boolean {
  const { since } = input
  if (since !== null && !input.lots.some((lot) => lot.decidedAt !== null && lot.decidedAt.getTime() > since.getTime())) return false
  return input.lots.reduce((sum, lot) => sum + lot.lotSize, 0) >= input.others + input.garments
}

/** The baskets a passed lot takes along, the oldest first, as far as its number goes; `looked`: garments of it that went on before. */
export function lotTakes<Basket extends { readonly garments: number }>(lotSize: number, looked: number, baskets: readonly Basket[]): Basket[] {
  let left = lotSize - looked
  return baskets.filter((basket) => {
    if (basket.garments > left) return false
    left -= basket.garments
    return true
  })
}

const refused = (code: ScanRefusal['code'], message: string, fix: string): ScanRefusal => ({ code, message, fix, final: false })

/** Done at the quality step of a product with a final inspection, before that inspection passed. */
export const waitsForInspectionRefusal = (basket: string): ScanRefusal => refused('WAITS_INSPECTION', `Basket ${basket} waits for the final inspection of its order.`, 'Open Final inspection: when it passes, the basket goes on by itself.')

/** Packing a basket whose quality step nobody did. */
export const notCheckedRefusal = (basket: string): ScanRefusal => refused('NOT_CHECKED', `Basket ${basket} is not checked yet: its product has a final inspection.`, 'Bring it back to Quality. It is packed after the inspection passed.')
