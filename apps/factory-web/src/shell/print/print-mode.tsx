/**
 * owr-b-21 (the Owner, 2026-11-30; the design has no print view): the office print view (`?print=1`) went, so no page is ever drawn
 * for paper. `usePrintMode` is kept ONLY because S4's ProjectFrame still asks; it always says no. The owner lane removes the use, then
 * this file goes.
 */

/** owr-b-21: no print; the owner lane removes the use. Always false: there is no print view any more. */
export function usePrintMode(): boolean {
  return false
}
