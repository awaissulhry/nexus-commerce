'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useToast } from '@nexus/ui/components'
import type { ColDef, GridApi, IRowNode, ValueSetterParams } from '@nexus/ui/grid'
import { begunCells } from '../lib/typed-cell/model'
import { STANDS_MS } from '../lib/typed-cell/use-typed-field'
import { TheirsBar } from '../lib/typed-cell/view/TheirsBar'
import { useTypedWords } from '../lib/typed-cell/words'

/** Two words for one value: the spaces round them, a comma or a point ("7,5", "7.50"). */
export function sameSaid(one: string, other: string): boolean {
  const a = one.trim()
  const b = other.trim()
  if (a === b) return true
  const number = (text: string) => (/^-?\d+([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : Number.NaN)
  return number(a) === number(b)
}

const words = (value: unknown): string => (value === null || value === undefined ? '' : String(value))

/** What the grid gives an editor that opens, and a list whose cells ask before they write. */
interface EditorParams<T> {
  readonly node: IRowNode<T>
  readonly column: { getColId(): string }
  readonly value?: unknown
}
export interface EditRequest<T> {
  readonly node?: IRowNode<T>
  readonly api?: GridApi<T>
  readonly column?: { getColId(): string }
  readonly colDef: ColDef<T>
  readonly newValue?: unknown
}

interface Typed<T> {
  readonly node: IRowNode<T> | null
  readonly colId: string
  readonly header: string | undefined
  readonly now: unknown
  readonly next: unknown
}

/**
 * The rule of a typed cell for the grid's own editors, once for every list: while an editor is open the grid reads its rows again, and what is typed goes with
 * the row's newest version, over what somebody else has just written there. So it is said first, with what stands there now; the cell shows theirs, and the
 * person writes theirs over it or leaves it. A cell somebody only passes through writes nothing (the grid's own rule), nor is a change of another cell of the row,
 * or the person's own save that comes home late, a reason to ask.
 */
export function useTheirsInGrid<T>(columns: ColDef<T>[]): { readonly columns: ColDef<T>[]; readonly asks: (event: EditRequest<T>) => boolean } {
  const t = useTypedWords()
  const { toast } = useToast()
  const cells = useRef(begunCells()).current
  /** The cell whose own words are written over theirs, by the answer. */
  const passed = useRef<string | null>(null)
  const bar = useRef<(() => void) | null>(null)
  const endBar = useCallback(() => {
    bar.current?.()
    bar.current = null
  }, [])
  useEffect(() => endBar, [endBar])

  /** True: not written, it is asked. */
  const holds = useCallback(
    ({ node, colId, header, now, next }: Typed<T>): boolean => {
      if (!node?.id) return false
      const key = `${node.id}:${colId}`
      if (passed.current === key) return false
      const { seen } = cells.ended(key, words(now))
      if (seen.some((one) => sameSaid(one, words(now))) || sameSaid(words(next), words(now))) {
        cells.knows(key, words(next))
        return false
      }
      endBar()
      const what = header ?? colId
      toast(
        <TheirsBar
          said={words(now).trim() === '' ? t('emptied', { what }) : t('changed', { what, now: words(now) })}
          mine={t('mine')}
          theirs={t('theirs')}
          keys={false}
          onMine={() => {
            passed.current = key
            cells.knows(key, words(next))
            node.setDataValue(colId, next as never)
            passed.current = null
          }}
          onTheirs={() => undefined}
          onReady={(over) => {
            bar.current = over
          }}
        />,
        'danger',
        { duration: STANDS_MS },
      )
      return true
    },
    [cells, endBar, t, toast],
  )

  const guarded = useMemo(
    () =>
      columns.map((column): ColDef<T> => {
        if (!column.cellEditor || column.cellEditorSelector) return column
        const { cellEditorParams: own, valueSetter } = column
        return {
          ...column,
          cellEditorParams: (params: EditorParams<T>) => {
            endBar()
            if (params.node.id) cells.began(`${params.node.id}:${params.column.getColId()}`, words(params.value))
            return typeof own === 'function' ? own(params) : own
          },
          ...(typeof valueSetter === 'function'
            ? {
                valueSetter: (params: ValueSetterParams<T>) =>
                  holds({ node: params.node, colId: params.column.getColId(), header: params.colDef.headerName, now: params.oldValue, next: params.newValue }) ? false : valueSetter(params),
              }
            : {}),
        }
      }),
    [columns, cells, endBar, holds],
  )
  const asks = useCallback(
    (event: EditRequest<T>): boolean => {
      const { node, api, column } = event
      if (!node || !api || !column) return false
      return holds({ node, colId: column.getColId(), header: event.colDef.headerName, now: api.getCellValue({ rowNode: node, colKey: column.getColId() }), next: event.newValue })
    },
    [holds],
  )
  return { columns: guarded, asks }
}
