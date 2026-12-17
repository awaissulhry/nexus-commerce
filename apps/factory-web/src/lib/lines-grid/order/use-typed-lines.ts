'use client'

import { useCallback, useMemo, useRef, type Dispatch, type SetStateAction } from 'react'
import type { Locale } from '../../i18n/locales'
import type { RowCells, RowResult, RowWrite } from '../model'
import type { AskRefusal } from './asks'
import type { OrderGridLine } from './model'
import { backStep, outStep, rowsWithTyped, stepOf, typedCellsOf, typedCount, undoTyped, withoutRows, type FaceOfProduct, type SameOfHost, type Typed, type TypedCells, type TypedLine } from './typed'

/**
 * Session 2 PR 4 (N10, D5) — what is typed on a confirmed order's Lines tab and waits for its Review window, on both doors: the steps, the
 * rows with them, the count of the bar, Undo and Discard. `type` is the grid's own write: a row that cannot go says why in its cell and stays
 * typed there; a good one becomes a step. The steps are the page's own state, so they are kept while another tab of the order is open.
 */
export interface TypedLines {
  readonly rows: readonly TypedLine[]
  readonly cells: TypedCells
  readonly count: number
  readonly type: (writes: readonly RowWrite[], refusalOf: (cells: RowCells, row: OrderGridLine | null) => AskRefusal | null) => RowResult[]
  /** Take out: the order's rows are typed to 0 pieces, the new rows go — one step, so one Undo brings them all back. */
  readonly takeOut: (keys: readonly string[]) => void
  /** "Put it back": the pieces as they were before the row was taken out. */
  readonly putBack: (keys: readonly string[]) => void
  /** How many new rows the last step took out while nothing else is typed: the bar still offers Undo. */
  readonly tookOut: number
  readonly undo: () => void
  readonly discard: () => void
  /** The rows that went (asked, saved): they do not come back with Undo. */
  readonly drop: (keys: readonly string[]) => void
}

export function useTypedLines(input: { readonly typed: Typed; readonly setTyped: Dispatch<SetStateAction<Typed>>; readonly rows: readonly OrderGridLine[]; readonly state: 'NOT_ASKED' | 'NOT_SAVED'; readonly faceOf: FaceOfProduct; readonly same?: SameOfHost; readonly locale: Locale; readonly words: (key: string, params?: Record<string, string | number>) => string }): TypedLines {
  const { typed, setTyped, rows: read, state, faceOf, same } = input
  const cells = useMemo(() => typedCellsOf(typed, read, same), [typed, read, same])
  const rows = useMemo(() => rowsWithTyped(read, cells, state, faceOf), [read, cells, state, faceOf])
  // The grid's writes run one after the other, outside a render: each reads what the one before typed.
  const now = useRef(input)
  now.current = input
  const keep = useCallback((next: Typed) => {
    now.current = { ...now.current, typed: next }
    setTyped(next)
  }, [setTyped])
  const type = useCallback<TypedLines['type']>(
    (writes, refusalOf) => {
      const { rows, locale, words, same } = now.current
      const before = typedCellsOf(now.current.typed, rows, same)
      const results = writes.map((write): RowResult => {
        const row = rows.find((entry) => entry.id === write.key) ?? null
        const refusal = refusalOf({ ...(before.get(write.key) ?? {}), ...write.cells }, row)
        if (refusal === null) return { key: write.key, ok: true }
        const waits = 'waits' in refusal && refusal.waits === true
        return { key: write.key, ok: false, cell: refusal.cell, words: 'key' in refusal ? words(refusal.key, refusal.params) : refusal.words[locale], ...(waits ? { waits } : {}) }
      })
      const good = writes.filter((write) => results.some((result) => result.key === write.key && result.ok))
      if (good.length > 0) keep([...now.current.typed, stepOf(good, rows)])
      return results
    },
    [keep],
  )
  const add = useCallback((step: Typed[number]) => (step.length > 0 ? keep([...now.current.typed, step]) : undefined), [keep])
  const count = typedCount(cells, read)
  return {
    rows,
    cells,
    count,
    type,
    takeOut: useCallback((keys) => add(outStep(keys)), [add]),
    putBack: useCallback((keys) => add(backStep(now.current.typed, keys, now.current.rows, now.current.same)), [add]),
    tookOut: count === 0 ? (typed.at(-1)?.filter((write) => write.out).length ?? 0) : 0,
    undo: useCallback(() => {
      // A step that changed nothing any more is gone with the one before it: one press always takes something back.
      const { rows, same } = now.current
      const before = JSON.stringify([...typedCellsOf(now.current.typed, rows, same)])
      let next = undoTyped(now.current.typed)
      while (next.length > 0 && JSON.stringify([...typedCellsOf(next, rows, same)]) === before) next = undoTyped(next)
      keep(next)
    }, [keep]),
    discard: useCallback(() => keep([]), [keep]),
    drop: useCallback((keys) => keep(withoutRows(now.current.typed, new Set(keys))), [keep]),
  }
}
