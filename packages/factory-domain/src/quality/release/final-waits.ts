/**
 * Garments that are checked on a sampling plan, or with one check of the whole order, have their final inspection on its own page: the basket's
 * "Done" at the quality step says nothing about it. Until that check is signed they wait for it, wherever their basket stands by then: at the
 * quality step, at packing, or past the last step. Pure: which baskets of one size and colour wait.
 *
 *   INSPECTION   no check is signed for them: it is not started yet, or it is open
 *   RELEASE      the check passed, and the garments wait for their release
 */
export const FINAL_WAITS = ['INSPECTION', 'RELEASE'] as const
export type FinalWait = (typeof FINAL_WAITS)[number]

/** A basket has reached its check: it stands at the last quality step of its own route, or past it (no step left counts; a route without one: only then). */
export function reachedCheck(route: readonly { readonly id: string; readonly seq: number; readonly workCentreKind: string }[], operationId: string | null): { readonly reached: boolean; readonly past: boolean } {
  if (operationId === null) return { reached: true, past: true }
  const at = route.find((step) => step.id === operationId)?.seq
  const quality = route.filter((step) => step.workCentreKind === 'INSPECTION').sort((a, b) => b.seq - a.seq)[0]?.seq
  const known = at !== undefined && quality !== undefined
  return { reached: known && at >= quality, past: known && at > quality }
}

/** How the garments of a work order are checked, when it is not on the basket. Null: on the basket. */
export interface OrderCheck {
  readonly why: 'PLAN' | 'OPEN_CHECK' | 'PASSED_CHECK'
  readonly inspectionId: string | null
}
export const finalWaitOf = (check: OrderCheck): FinalWait => (check.why === 'PASSED_CHECK' ? 'RELEASE' : 'INSPECTION')

export interface FinalBasket {
  readonly bundleId: string
  /** The good garments of it that no release of its own names yet. */
  readonly garments: number
}

/**
 * The baskets of one cell that wait, of those at the quality step or past it. `releasedWithoutBasket`: a check of the whole order releases a number of the cell and names no basket, so
 * that number is taken off the baskets that came first; what is left waits.
 */
export function waitingBaskets(baskets: readonly FinalBasket[], releasedWithoutBasket: number): string[] {
  let free = releasedWithoutBasket
  return baskets
    .filter((basket) => {
      if (free >= basket.garments) {
        free -= basket.garments
        return false
      }
      free = 0
      return true
    })
    .map((basket) => basket.bundleId)
}
