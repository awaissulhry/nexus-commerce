/**
 * Listing readiness — how wide the Markets column is.
 *
 * Markets takes the room the other columns leave, measured by the page (`products/next/_shell/fitColumn.ts`) again whenever a
 * column or the screen changes. It used AG's `flex` until 2026-12-24: that left a gap when another column got its width
 * later, and on a phone AG hid the flex column for good while it waited for free width. A saved column layout may still
 * remember the `flex`; it is read without it. Pure.
 */
/** The part of a saved grid layout this reads (AG's `GridState`, structurally — AG types stay inside the DS). */
interface SizingState { columnSizing?: { columnSizingModel: Array<{ colId: string; width?: number; flex?: number | null }> } }

/** Markets is never narrower than this: every store on /listings, one store's markets on its page, one chip on a market page. */
export const MARKETS_MIN_WIDTH = { all: 330, store: 240, market: 150 } as const

/** A saved layout, without Markets' `flex`. */
export function withoutMarketsFlex<S extends SizingState>(state: S | undefined): S | undefined {
  const model = state?.columnSizing?.columnSizingModel
  if (!state || !model?.some((c) => c.colId === 'markets' && c.flex != null)) return state
  return {
    ...state,
    columnSizing: { ...state.columnSizing, columnSizingModel: model.map((c) => (c.colId === 'markets' ? { colId: c.colId, width: c.width ?? MARKETS_MIN_WIDTH.all } : c)) },
  }
}
