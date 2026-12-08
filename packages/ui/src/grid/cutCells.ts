/**
 * GDS — a cell whose words do not fit (glitch hunt 2026-12-07, gh-b-19 VS2). Pure, so the rules are tested here; the
 * DOM half is `hooks/useCutCells.ts`, the "…" is `theme/grid.css`.
 *
 * The S2 visual review found words cut mid-letter with no way to read the rest: dates "16/11/202(", ids "SEED-SO-000",
 * chips "Order requests fron". The engine's stylesheet now ends such words in "…"; this file decides WHICH words a cell
 * cut, so the grid can show them whole — under the pointer (a `title`, as a header cut short already does, grid audit
 * A11) and on keyboard focus (the DS tooltip's bubble, placed as `Tooltip`'s portal places its own).
 */

/** One box inside a cell, as the browser measured it. */
export interface CutBox {
  scrollWidth: number
  clientWidth: number
  scrollHeight: number
  clientHeight: number
  /** Computed `overflow-x` / `overflow-y`: only a box that clips (`hidden`, `clip`, `auto`, `scroll`) can hide words. */
  overflowX: string
  overflowY: string
}

/** A pixel of rounding is not a cut. */
const SLACK = 1

/** The box hides part of what it holds: wider (an ellipsis, a hard cut) or taller (a clamp) than it shows, and it clips. */
export function cutsWords(box: CutBox): boolean {
  const wide = box.overflowX !== 'visible' && box.scrollWidth - box.clientWidth > SLACK
  const tall = box.overflowY !== 'visible' && box.scrollHeight - box.clientHeight > SLACK
  return wide || tall
}

/**
 * The words to show whole, from the text of each box that cut: one line per line of text, trimmed, without blank lines
 * or a line said twice. '' when nothing was cut.
 */
export function cutText(parts: readonly string[]): string {
  const lines: string[] = []
  for (const part of parts) {
    for (const raw of part.split('\n')) {
      const line = raw.replace(/\s+/g, ' ').trim()
      if (line && !lines.includes(line)) lines.push(line)
    }
  }
  return lines.join('\n')
}

/** What a column says about its own tooltip; a column that has one keeps it, and the grid adds none. */
export interface ColumnTooltipFacts {
  tooltipField?: unknown
  tooltipValueGetter?: unknown
  tooltipComponent?: unknown
}

export function hasOwnTooltip(col: ColumnTooltipFacts | null | undefined): boolean {
  return !!col && (col.tooltipField != null || col.tooltipValueGetter != null || col.tooltipComponent != null)
}

export interface Rect { left: number; right: number; top: number; bottom: number; width: number }
export interface TipPlace { left: number; top: number; arrow: number; below: boolean }

/**
 * Where the bubble sits: centred over the cell, kept 8 px inside the window, and under the cell only when there is no
 * room above it — the DS `Tooltip`'s portal rule (primitives/Tooltip.tsx), so the two read as one. `arrow` is the
 * pointer's x inside the bubble.
 */
export function tipPlace(anchor: Rect, tip: { width: number; height: number }, view: { width: number; height: number }, pad = 8, gap = 8): TipPlace {
  const center = anchor.left + anchor.width / 2
  const left = Math.max(pad, Math.min(center - tip.width / 2, view.width - tip.width - pad))
  const below = anchor.top - tip.height - gap < pad && anchor.bottom + gap + tip.height <= view.height - pad
  const top = below ? anchor.bottom + gap : Math.max(pad, anchor.top - gap - tip.height)
  return { left, top, arrow: Math.max(10, Math.min(center - left, tip.width - 10)), below }
}
