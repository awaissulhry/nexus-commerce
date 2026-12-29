/**
 * The list frame's rules (Owner rule 2026-10-29, design 00 "tables: key hints and selection"), pure: what the header
 * checkbox shows, how a selection grows and shrinks (one row, a shift range, every loaded row), how the keys move the
 * focus, and which keys the footer's information icon lists. Every Office list with actions over many rows uses the
 * same frame (`ListFrame.tsx`), so these rules are the same on every list.
 */

/** The header checkbox: none, some (mixed) or every loaded row selected. */
export type SelectAllState = 'none' | 'some' | 'all'

export function selectAllState(loaded: readonly string[], selected: readonly string[]): SelectAllState {
  if (loaded.length === 0) return 'none'
  const held = new Set(selected)
  const count = loaded.filter((id) => held.has(id)).length
  return count === 0 ? 'none' : count === loaded.length ? 'all' : 'some'
}

/** The same ids, in any order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((id) => set.has(id))
}

/** One row in or out of the selection (x on the focused row, a click on its box). */
export function toggleId(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((held) => held !== id) : [...selected, id]
}

/**
 * Shift-click: every row between the last one ticked (`anchor`) and this one, in the list's order, takes this row's new
 * state; rows outside the range keep theirs. Without an anchor in the list, only this row changes.
 */
export function rangeIds(order: readonly string[], selected: readonly string[], anchor: string | null, target: string, on: boolean): string[] {
  const from = anchor === null ? -1 : order.indexOf(anchor)
  const to = order.indexOf(target)
  if (to < 0) return [...selected]
  const [start, end] = from < 0 ? [to, to] : from < to ? [from, to] : [to, from]
  const range = new Set(order.slice(start, end + 1))
  const kept = selected.filter((id) => !range.has(id))
  return on ? [...kept, ...order.slice(start, end + 1)] : kept
}

/** Header checkbox pressed: every loaded row in, or (when all are in) every loaded row out; rows not loaded keep theirs. */
export function toggleAll(loaded: readonly string[], selected: readonly string[]): string[] {
  const loadedSet = new Set(loaded)
  const others = selected.filter((id) => !loadedSet.has(id))
  return selectAllState(loaded, selected) === 'all' ? others : [...others, ...loaded]
}

/** The row j / k (↓ / ↑) moves to: the next or previous one, held at the ends; from no row, the first. */
export function nextRowIndex(current: number | null, delta: 1 | -1, count: number): number | null {
  if (count === 0) return null
  if (current === null || current < 0) return 0
  return Math.min(count - 1, Math.max(0, current + delta))
}

/** One key of a list: what to press (each part a key cap) and what it does (a message key, or words). */
export interface ListKey {
  keys: readonly string[]
  /** A message key of `lists` (`keys.open`), or the list's own words. */
  does: string
}

/** The keys every frame has; a list adds its own (`c` new …) in front. */
export const FRAME_KEYS: readonly ListKey[] = Object.freeze([
  { keys: ['/'], does: 'keys.search' },
  { keys: ['j', 'k'], does: 'keys.rows' },
  { keys: ['↑', '↓'], does: 'keys.cells' },
  { keys: ['↵'], does: 'keys.open' },
  { keys: ['x'], does: 'keys.select' },
  { keys: ['⇧', 'click'], does: 'keys.range' },
  { keys: ['Tab'], does: 'keys.leave' },
  { keys: ['⌥', 'Z'], does: 'keys.undo' },
  { keys: ['?'], does: 'keys.help' },
])

/** The list's own keys first, then the frame's (one entry per key). */
export function listKeys(own: readonly ListKey[] = [], withSelection = true): ListKey[] {
  const frame = FRAME_KEYS.filter((entry) => withSelection || (entry.does !== 'keys.select' && entry.does !== 'keys.range'))
  const seen = new Set(own.map((entry) => entry.keys.join('+')))
  return [...own, ...frame.filter((entry) => !seen.has(entry.keys.join('+')))]
}

/** A keydown the list may act on: no modifier, and not typed into a field, a menu or a dialog. */
export function isListKey(
  event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean },
  target: { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown } | null,
): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  if (!target) return true
  if (target.isContentEditable) return false
  const tag = (target.tagName ?? '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false
  return !(target.closest?.('[role="dialog"], [role="menu"], [role="listbox"]') ?? null)
}

/**
 * Several frames on one page (a record's tabs, two lists side by side): the list keys belong to ONE of them — the frame
 * that holds the focus, else the page's first frame. `own` is this frame's place among the page's frames, `holding`
 * the place of the frame the focus is in (null: none).
 */
export function ownsKeys(own: number, holding: number | null): boolean {
  return holding === null ? own === 0 : own === holding
}


/** One page of rows (Owner answer L3: 50). */
export const FIT_ROWS = 50

/**
 * How the grid takes its height (Owner, 2026-10-29: no dead space). Up to one page of rows it is exactly as tall as its
 * rows (`fit`: AG's 150 px minimum body, kept for its overlay, is lifted); with more (after "Show N more") it keeps a
 * bounded height and scrolls inside, its header in view. No row at all keeps AG's minimum for the "no rows" overlay.
 */
export function gridLayout(rowCount: number): { domLayout: 'autoHeight' | 'normal'; fit: boolean } {
  return rowCount <= FIT_ROWS ? { domLayout: 'autoHeight', fit: rowCount > 0 } : { domLayout: 'normal', fit: false }
}

// ---- End check (B-TH-245): the cell a row click was on
/** The element a click landed on, as far as the row click needs it (a DOM element, or a test's stand-in). */
export interface ClickTarget {
  readonly isConnected: boolean
  closest(selector: string): { getAttribute(name: string): string | null } | null
}

/**
 * The column of the cell a row click was on. A double click on a cell that edits makes it its editor before the grid reports the
 * row's clicks, so the clicked element is no longer on the page: the grid's focused cell answers then (never "no cell", which
 * would open the record instead of the editor).
 */
export function clickedColumn(target: ClickTarget | null | undefined, focused: string | null): string | null {
  if (!target) return null
  if (!target.isConnected) return focused
  return target.closest('.ag-cell')?.getAttribute('col-id') ?? null
}
// ---- end B-TH-245

/** What answers a press itself inside a row: a link, a button, a box, a field. The row leaves such a click and such a key alone. */
const OWN_CONTROL = 'a, button, input, select, textarea, label, [role="button"], [role="switch"], [role="checkbox"], .ag-selection-checkbox, [contenteditable="true"]'
export const onOwnControl = (target: { closest?: (selector: string) => unknown } | null | undefined): boolean => !!target?.closest?.(OWN_CONTROL)

// ---- F-SA-279 (sales page plan N5, N4; picks R5, P9, P11; 11-customer-page §3.7): a list that drives a dock — opt-in `active`
/** The class AG puts on the row a dock shows (the picked row stays marked while the focus moves on). */
export const ACTIVE_ROW_CLASS = 'fw-list-row-active'

/**
 * A focus change the grid reports this soon after a pointer press inside it is the click's (the row click picks at once, a link or a
 * button keeps its own click): only the keys' focus moves (↑ / ↓, j / k, Tab) are reported as "the focus is on this row now".
 */
export const POINTER_FOCUS_MS = 400

/** Whether a cell focus the grid reports is a row the keys moved to (not a pinned row, not the header, not a pointer's). */
export function focusReported(input: { readonly rowIndex: number | null | undefined; readonly pinned: string | null | undefined; readonly sincePointer: number }): boolean {
  if (input.rowIndex === null || input.rowIndex === undefined || input.rowIndex < 0) return false
  if (input.pinned) return false
  return input.sincePointer >= POINTER_FOCUS_MS
}

/** ⌘↵ (Ctrl ↵ elsewhere) on a row: its record in a new tab (Enter alone opens it here). */
export const isNewTabKey = (event: { readonly key: string; readonly metaKey: boolean; readonly ctrlKey: boolean }): boolean => event.key === 'Enter' && (event.metaKey || event.ctrlKey)

/** The key a list that drives a dock adds to its footer's keys (the frame's own words). */
export const ACTIVE_KEYS: readonly ListKey[] = Object.freeze([{ keys: ['⌘', '↵'], does: 'keys.openNewTab' }])
// ---- end F-SA-279
