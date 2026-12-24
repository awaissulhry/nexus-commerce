/**
 * Shift + click ticks from the last tick to this one. When the last tick stands on another page, or in another order of the
 * rows, that range runs over rows nobody sees (row 3 of page 1 to row 4 of page 2: 102 rows). Then the press ticks its own row
 * only, and the next range starts there. Pure; `PageRowsSelectionHeader` hears the presses.
 */
export interface RangeAnchor {
  /** A press on the box of a row. True: tick this row alone, do not let the grid make a range. */
  press: (page: number, shift: boolean) => boolean
  /** The rows were put in another order, or filtered. */
  forget: () => void
}
export function rangeAnchor(): RangeAnchor {
  let page: number | null = null
  return {
    press: (at, shift) => {
      const alone = shift && page !== at
      page = at
      return alone
    },
    forget: () => { page = null },
  }
}
