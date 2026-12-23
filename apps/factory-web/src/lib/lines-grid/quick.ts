import { choicesOf } from './choices'
import type { CellInput, LinesGridColumn, RowCells } from './model'

/**
 * A line typed the short way, pure: after a choice the next empty cell of the row opens by itself (`order`: the product, its leather, its
 * colour, its size, the pieces). A cell with ONE thing to choose fills itself; one with nothing to choose is passed over. What is filled
 * already is left as it is.
 */
export interface QuickSteps {
  /** The cells that fill themselves. */
  readonly fills: ReadonlyArray<{ readonly colId: string; readonly input: CellInput }>
  /** The cell that opens; null: the row has all it needs. */
  readonly open: string | null
}

const isEmpty = <R,>(column: LinesGridColumn<R>, line: R | null, cells: RowCells): boolean => {
  const typed = cells[column.colId]
  if (!typed) return column.text(line).trim() === ''
  return typed.kind === 'clear' ? true : typed.kind === 'words' ? typed.text.trim() === '' : typed.kind === 'number' ? typed.value === null : false
}

export function quickStepsOf<R>(order: readonly string[], columns: ReadonlyMap<string, LinesGridColumn<R>>, line: R | null, cells: RowCells, from: string): QuickSteps {
  const now: Record<string, CellInput> = { ...cells }
  const fills: { colId: string; input: CellInput }[] = []
  for (const colId of order.slice(order.indexOf(from) + 1)) {
    const column = columns.get(colId)
    if (!column?.edit || !(column.editable?.(line) ?? true) || !isEmpty(column, line, now)) continue
    const first = column.edit.kind === 'number' ? (column.edit.first?.(line, now) ?? null) : null
    if (first !== null) {
      const input: CellInput = { kind: 'number', value: first }
      fills.push({ colId, input })
      now[colId] = input
      continue
    }
    if (column.edit.kind !== 'list') return { fills, open: colId }
    // "Made to measure" and one's own words stand under a list of chips: they are a way out, not a choice that is made for the person.
    const offered = column.edit.options(line, now)
    if (offered.length === 0 && !column.edit.chips) continue
    if (offered.length !== 1) return { fills, open: colId }
    const input: CellInput = { kind: 'pick', value: offered[0]!.value, label: offered[0]!.label }
    fills.push({ colId, input })
    now[colId] = input
  }
  return { fills, open: null }
}

/** The choices drawn as buttons on a phone's card: few enough to see at once. */
export const quickChoicesOf = <R,>(column: LinesGridColumn<R> | undefined, line: R | null, cells: RowCells, most: number): ReturnType<typeof choicesOf> => {
  if (column?.edit?.kind !== 'list') return []
  const offered = column.edit.options(line, cells)
  // A product with no sizes of its own: what stands under the chips ("Made to measure") is the choice.
  if (offered.length === 0) return [...(column.edit.chips?.more(line) ?? [])]
  return offered.length > most ? [] : [...offered]
}
