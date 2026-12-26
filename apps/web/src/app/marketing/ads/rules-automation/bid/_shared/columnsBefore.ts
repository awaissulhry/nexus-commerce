/**
 * The columns a person switched on or off in the table this list had before, read once from this browser. Only what differs
 * from that table's own start is a choice of theirs; the rest follows the new list. Widths and order are not taken over.
 */
import { readLastUsed } from '@/design-system/grid'

/** colId → hidden, only where the person chose otherwise than `startedHidden`. `known`: the columns the old table had. Pure. */
export function picksOf(hidden: readonly string[] | null | undefined, startedHidden: readonly string[], known: readonly string[]): Map<string, boolean> {
  if (!hidden) return new Map()
  const off = new Set(hidden), start = new Set(startedHidden)
  return new Map(known.filter((id) => off.has(id) !== start.has(id)).map((id) => [id, off.has(id)]))
}
export function columnsBefore(surface: string, startedHidden: readonly string[], known: readonly string[]): Map<string, boolean> {
  if (typeof window === 'undefined') return new Map()
  const state = readLastUsed(surface)?.gridState as { columnVisibility?: { hiddenColIds?: string[] } } | undefined
  return state ? picksOf(state.columnVisibility?.hiddenColIds ?? [], startedHidden, known) : new Map()
}
