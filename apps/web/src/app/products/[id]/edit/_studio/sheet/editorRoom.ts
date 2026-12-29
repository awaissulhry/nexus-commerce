/**
 * Room for a cell's editor (2026-12-24).
 *
 * An editor hangs under its cell and is never wider than the space from the cell to the right edge of the window
 * (`editorBox`, the design system). On a cell at that edge — where Tab and the right arrow always put you — it was as
 * narrow as the column: the five bullet fields 48px wide, "Bull/et 1", a description three words a line. So the sheet
 * first moves a little to the left, as Excel and Google Sheets do, and the editor opens at its own width.
 */

/** The width an editor asks for: written text and lists read best wide; a number or a short text needs less. */
export function editorWish(column: { kind?: string; shape?: string; slotGroup?: unknown } | undefined): number {
  if (column?.kind === 'longtext' || column?.slotGroup || column?.shape === 'list') return 572
  return 392
}

export interface EditorRoomFacts {
  /** The cell's left edge and the window's right edge, in pixels. */
  cellLeft: number
  windowWidth: number
  /** Where the columns that do not scroll end: the cell must stay clear of them. */
  fixedRight: number
  scrollLeft: number
  maxScroll: number
  wish: number
}

/** The new scroll position, or `null` when the editor has its room already or the sheet cannot give more. */
export function scrollForEditor(f: EditorRoomFacts): number | null {
  const missing = f.wish - (f.windowWidth - f.cellLeft)
  if (missing <= 0) return null
  const give = Math.min(missing, f.cellLeft - f.fixedRight, f.maxScroll - f.scrollLeft)
  return give > 8 ? Math.round(f.scrollLeft + give) : null
}

/** Does this key open an editor on a focused cell? A letter, a digit, Enter, F2 — never a shortcut or an arrow. */
export function opensEditor(key: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  if (key.ctrlKey || key.metaKey || key.altKey) return false
  return key.key === 'Enter' || key.key === 'F2' || (key.key.length === 1 && key.key !== ' ')
}
