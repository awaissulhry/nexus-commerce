/**
 * Which line of a cell's pick list is lit when the list opens, or when the typed words change.
 *
 * Until 27 December 2026 it was always the first one, so Enter or Tab in a list that somebody only looked at took the first
 * choice of the channel ("New", or an empty cell). Now: typed words light the first match; else the value the cell has; in a
 * list for many values, and in an empty cell, none. The arrows and the mouse light a line as before.
 */
export function litLine(p: { query: string; many: boolean; shown: readonly string[]; current: string }): number {
  if (p.query.trim()) return 0
  return p.many ? -1 : p.shown.indexOf(p.current)
}

/** Enter and Tab: is there a line to take? No line is lit, or the lit one is what the cell has: the cell is left as it is. */
export const takesLine = (p: { lit: number; many: boolean; shown: readonly string[]; current: string }): boolean =>
  p.lit >= 0 && (p.many || p.shown[p.lit] !== p.current)
