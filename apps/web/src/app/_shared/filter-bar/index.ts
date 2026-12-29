/**
 * The collapsible filter bar for a page with many filters (Products, 2026-12-24).
 *
 *   const bar = useFilterBar({ groups, filters, open, onOpenChange, onClear, saveView, host })
 *   <GridToolbar>{search}{!bar.phone && <FiltersButton bar={bar} />}…</GridToolbar>
 *   <FiltersRow bar={bar} lead={…} phoneEnd={…} />
 *
 * Closed: the button with the number of filters that are on, and one slim line with only those. Open: every filter in its group,
 * with "Find a filter". A new filter is one more entry in `filters` with its `group`; 20 and more need no new design.
 * The page keeps `open` and remembers it for the person; Escape on the page asks `bar.escape(event.target)` first.
 */
export { FiltersButton, FiltersRow } from './FiltersBar'
export { useFilterBar, type FilterBarOptions, type FilterBarState } from './useFilterBar'
export type { BarFilter, FilterGroup } from './filterBarModel'
