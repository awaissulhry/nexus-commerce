/**
 * AG's own words in the DS's voice (grid audit E14, 2026-10-13): sentence case and UK spelling, so a header menu reads
 * as one list — "Pin column" above "Customise columns…", not "Pin Column". Only words AG shows by itself; a page that
 * passes its own `localeText` overrides only the keys it names (NexusGrid merges it over these).
 */
export const GRID_LOCALE_TEXT: Readonly<Record<string, string>> = {
  pinColumn: 'Pin column',
  pinLeft: 'Pin left',
  pinRight: 'Pin right',
  noPin: 'No pin',
  pinRow: 'Pin row',
  autosizeThisColumn: 'Autosize this column',
  autosizeAllColumns: 'Autosize all columns',
  resetColumns: 'Reset columns',
  columnChooser: 'Choose columns',
  columnFilter: 'Column filter',
  expandAll: 'Expand all row groups',
  collapseAll: 'Collapse all row groups',
  copyWithHeaders: 'Copy with headers',
  copyWithGroupHeaders: 'Copy with group headers',
  csvExport: 'CSV export',
  excelExport: 'Excel export',
  sortAscending: 'Sort ascending',
  sortDescending: 'Sort descending',
  sortUnSort: 'Clear sort',
  // The engine's empty state says the same (renderers/overlays.tsx `GridNoRowsOverlay`).
  noRowsToShow: 'Nothing here',
  // The selection column's ticks, in the DataGrid's words (`datagrid/cells.tsx`). AG names the header tick
  // "Column with Header Selection" and a row tick "Press Space to toggle row selection"; AG adds the state itself
  // ("Select row (checked)"). 2026-12-11.
  ariaHeaderSelection: 'Select all rows',
  ariaRowToggleSelection: 'Select row',
  ariaRowSelectionDisabled: 'Selection unavailable',
  // The keyboard hints AG reads out (header cell description, row announcement), plain and short.
  ariaRowSelectAll: 'Space selects or clears all rows',
  ariaRowSelect: 'Space selects this row',
  ariaRowDeselect: 'Space clears this row',
}

/** How far the header tick reaches — AG's `rowSelection.selectAll` (AG's own default is `all`). */
export type GridSelectAllReach = 'all' | 'filtered' | 'currentPage'

const REACH_WORDS: Readonly<Record<GridSelectAllReach, { name: string; hint: string }>> = {
  all: { name: 'Select all rows', hint: 'Space selects or clears all rows' },
  filtered: { name: 'Select all shown rows', hint: 'Space selects or clears all shown rows' },
  currentPage: { name: 'Select all rows on this page', hint: 'Space selects or clears all rows on this page' },
}

/**
 * The header tick's name and hint say what it selects (2026-12-11): read from the grid's `rowSelection` —
 * `gridSelection()` defaults to `currentPage`, AG to `all`. A legacy string `rowSelection` or none: AG's `all`.
 */
export function selectAllWords(rowSelection: unknown): { ariaHeaderSelection: string; ariaRowSelectAll: string } {
  const reach = rowSelection && typeof rowSelection === 'object' ? (rowSelection as { selectAll?: GridSelectAllReach }).selectAll : undefined
  const w = REACH_WORDS[reach && reach in REACH_WORDS ? reach : 'all']
  return { ariaHeaderSelection: w.name, ariaRowSelectAll: w.hint }
}
