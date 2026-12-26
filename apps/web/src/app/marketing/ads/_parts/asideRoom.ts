/**
 * How high the panel beside the steps may be: down to the save bar, and never under the floating "Ask AI". Pure; `MakerPage`
 * measures and sets it. `null`: the panel stands below the steps (a narrow window) and is as high as what it says.
 */
export interface AsidePlace {
  /** It sticks beside the steps. */
  beside: boolean
  /** Its upper edge, the upper edge of the save bar, and of the floating button (null: there is none), in the window. */
  top: number; bar: number; float: number | null
}
/** Under this it would be a slit, not a panel: then the page scrolls it. */
const LEAST = 200, GAP = 12
export function asideRoom({ beside, top, bar, float }: AsidePlace): number | null {
  return beside ? Math.max(LEAST, Math.round(Math.min(bar, float ?? bar) - top - GAP)) : null
}
