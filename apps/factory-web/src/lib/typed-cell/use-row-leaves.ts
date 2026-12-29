import { useEffect, useMemo, useRef, type FormEvent } from 'react'
import { useTypedWords } from './words'

export interface RowLeaves {
  /** The cell of this row opened for typing; `by`: the key that opened it, where one did. */
  readonly began: (row: string, by?: Event | null) => void
  /** `onInput` of what stands round the sheet: something was typed. */
  readonly typing: (event: FormEvent) => void
  readonly closed: () => void
}

/** A figure or a letter pressed on a cell opens it with that in it: something is typed already. */
const typedBy = (by: Event | null | undefined): boolean => ((by as KeyboardEvent | null | undefined)?.key ?? '').length === 1

/**
 * A row may leave its sheet while somebody types in it: it has another state now, somebody took it out. The grid closes the cell with it and writes nothing.
 * The page says so (`say`): else its person believes the words written.
 */
export function useRowLeaves(has: (row: string) => boolean, say: (words: string) => void): RowLeaves {
  const t = useTypedWords()
  const open = useRef<{ readonly row: string; typed: boolean } | null>(null)
  /** The row typed in last, read from the page: the grid tells a moment later that a cell opened, and quick keys (a scanner) come before that. */
  const typedRow = useRef<string | null>(null)
  useEffect(() => {
    const cell = open.current
    if (!cell || has(cell.row)) return
    const typed = cell.typed || typedRow.current === cell.row
    open.current = null
    typedRow.current = null
    if (typed) say(t('left'))
  })
  return useMemo(
    () => ({
      began: (row, by) => void (open.current = { row, typed: typedBy(by) }),
      typing: (event) => {
        // A row that is ticked is not typed in: a tick gives `input` too.
        if (!(event.target instanceof Element) || event.target.matches('[type=checkbox], [type=radio]')) return
        const row = event.target.closest('.ag-row')?.getAttribute('row-id')
        if (row) typedRow.current = row
        else if (open.current && event.target.closest('.ag-popup')) open.current.typed = true
      },
      closed: () => {
        if (typedRow.current === open.current?.row) typedRow.current = null
        open.current = null
      },
    }),
    [],
  )
}
