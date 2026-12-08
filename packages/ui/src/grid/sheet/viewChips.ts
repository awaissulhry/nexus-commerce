/**
 * PES.1 — the View-bar chip contract: the shapes and the pure derivations every consumer would otherwise write for
 * itself. Pure and import-free, so they are testable without a browser and so a producer computing a chip does not need
 * React to do it.
 *
 * Bulk operations DS-1 (2026-12-08): moved from the product studio (`_studio/types.ts` + `_studio/viewChips.ts`) into the
 * design system with the sheet surface that renders them. The studio re-exports them from `_studio/types.ts`.
 */

/**
 * The cells a chip is about, as `rowId → affected column ids`.
 *
 * Cell-level and not two flat lists, because "rows AND columns" is a projection of this and the
 * reverse is not: from `{rows, cols}` you cannot tell WHICH cell in the rectangle was the reason,
 * so a renderer could not highlight the seven actually-missing cells inside a 7 × 12 grid. Rows are
 * the keys; columns are the union of the values (`viewChipRows` / `viewChipColumns` derive both).
 */
export interface ViewChipCells {
  byRow: Readonly<Record<string, readonly string[]>>
}

export interface ViewChipCount {
  n: number
  unit: 'cells' | 'rows' | 'columns' | 'variants' | 'combinations' | 'axes' | 'drafts'
}

export interface ViewChip {
  compactLabel?: string
  /** Stable, and the URL value when this chip is selected — `missing-required`, `ai-drafts`. */
  id: string
  label: string
  tone?: 'warning' | 'danger' | 'info' | 'neutral'
  /**
   * 🔴 `null` is NOT zero. `null` means nobody has counted yet (the fetch is in flight, or the
   * endpoint that would answer is not there); `0` means counted, and there are none. A renderer
   * shows `null` as a pending chip with no number and must never print `(0)` for it — that would
   * state "we checked, there are none" on the strength of not having checked.
   */
  /** Producer-owned quantity and unit; cells describe filter breadth, never replace this count. */
  count: ViewChipCount | null
  /** Hide the chip entirely at a REAL zero. Default true: "Missing required (0)" is noise. */
  hideWhenZero?: boolean
  /** Why the count is `null`, or what the chip means. The producer's own words. */
  note?: string
  /** Empty while `count` is null. */
  cells: ViewChipCells
}

export const EMPTY_VIEW_CHIP_CELLS: ViewChipCells = { byRow: {} }

/** Rows a chip affects — the keys of `byRow`. */
export function viewChipRows(cells: ViewChipCells): string[] {
  return Object.keys(cells.byRow).filter((id) => cells.byRow[id].length > 0)
}

/** Filter breadth only. This is not the chip's displayed quantity. */
export function viewChipColumnCountLabel(chip: ViewChip): string | null {
  if (chip.count === null) return null
  const columns = viewChipColumns(chip.cells).length
  return `${columns} ${columns === 1 ? 'column' : 'columns'}`
}

export function viewChipSummary(chip: ViewChip): string {
  if (chip.count === null) return chip.note ?? 'Not counted yet'
  if (chip.count.unit !== 'cells') return viewChipCountLabel(chip)!
  const rows = viewChipRows(chip.cells).length
  const cells = Object.values(chip.cells.byRow).reduce((n, keys) => n + new Set(keys).size, 0)
  return `${cells} affected ${cells === 1 ? 'cell' : 'cells'} across ${viewChipColumnCountLabel(chip)} and ${rows} ${rows === 1 ? 'row' : 'rows'}`
}

/** Columns a chip affects — the union of the values, first-seen order, de-duplicated. */
export function viewChipColumns(cells: ViewChipCells): string[] {
  const seen = new Set<string>()
  for (const cols of Object.values(cells.byRow)) for (const c of cols) seen.add(c)
  return [...seen]
}

/** Is this cell one of the chip's? For a renderer marking the actual cells, not the rectangle. */
export function viewChipHasCell(cells: ViewChipCells, rowId: string, colId: string): boolean {
  return cells.byRow[rowId]?.includes(colId) ?? false
}

/**
 * Should this chip be on screen at all?
 *
 * A chip that has never been counted (`count: null`) STAYS — it is the thing telling the operator
 * that a count is pending or unavailable, and hiding it would silently answer "none". Only a real,
 * measured zero can hide, and only when the producer asked for that.
 */
export function isViewChipVisible(chip: ViewChip, activeId?: string | null): boolean {
  // A selected filter stays selected at zero, with a visible way to clear it.
  if (chip.id === activeId) return true
  if (chip.count === null) return true
  if (chip.count.n === 0) return chip.hideWhenZero !== false ? false : true
  return true
}

/**
 * What the chip's count reads as.
 *
 * 🔴 `null` never renders as `0`. The two are different claims — "not counted" versus "counted,
 * none" — and collapsing them is the same class of lie as a 0% readiness chip on a scope nobody
 * scored (feedback_100_percent_honest_ui).
 */
export function viewChipCountLabel(chip: ViewChip): string | null {
  if (chip.count === null) return null
  const { n, unit } = chip.count
  const word = n === 1 ? (unit === 'axes' ? 'axis' : unit.slice(0, -1)) : unit
  return `${n} ${word}`
}

/**
 * Does this chip wear an alarm glyph? (§6.2 / DS1-11.)
 *
 * 🔴 The bar used to render an `AlertTriangle` for EVERY chip in its `.map()`, so PES.8's
 * "✦ AI drafts (12)" — a count of *available work* — wore an alarm. A warning glyph on a
 * non-warning is a **false positive**, which costs more than a missing one: it teaches operators
 * that the alarm means nothing, and then the real alarms mean nothing too.
 *
 * Two lanes asked that the fix wait for §6.3's move of the warning component, so that the glyph
 * became a property of the chip's KIND rather than of whichever component draws the bar. That
 * condition is met without the move: `ViewChip.tone` is already in the contract and already
 * produced — the master's `missing-required` is `warning`, the channel's three are
 * `danger`/`warning`/`danger`, and `ai-drafts` deliberately sets none. So the kind was always
 * there; only the renderer was ignoring it.
 *
 * `info` and `neutral` are NOT alarms. An untoned chip is not an alarm either — a producer that has
 * not said its chip is a warning has not said it is one, and the renderer must not decide for it.
 */
export function viewChipIsAlarm(chip: ViewChip): boolean {
  return chip.tone === 'warning' || chip.tone === 'danger'
}
