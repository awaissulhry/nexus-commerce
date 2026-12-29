'use client'

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useToast } from '@nexus/ui/components'
import type { ColDef, GridApi, IRowNode, ValueSetterParams } from '@nexus/ui/grid'
import { begunCells } from '../lib/typed-cell/model'
import { STANDS_MS } from '../lib/typed-cell/use-typed-field'
import { TheirsBar } from '../lib/typed-cell/view/TheirsBar'
import { useTypedWords } from '../lib/typed-cell/words'

// The grid is always asked for what is stored (`from: 'data'`): by itself it gives back the words being typed, and the question would name the person's own.

/** Two words for one value: the spaces round them, a comma or a point ("7,5", "7.50"). A code is no number: "007" is not "7". */
export function sameSaid(one: string, other: string): boolean {
  const a = one.trim()
  const b = other.trim()
  if (a === b) return true
  const number = (text: string) => (/^-?(0|[1-9]\d*)([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : Number.NaN)
  return number(a) === number(b)
}

const words = (value: unknown): string => (value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value))

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i
/** What the cell says to a reader: the word of a choice, the grid's own way to write it, else as it is. Null: only a code or an id is known, and nobody is shown that. */
export function readerWords(value: unknown, options: unknown, formatted: unknown): string | null {
  const raw = words(value)
  if (Array.isArray(options)) {
    const option = (options as readonly { readonly value?: unknown; readonly label?: unknown }[]).find((entry) => String(entry.value) === raw)
    return typeof option?.label === 'string' ? option.label : raw === '' ? '' : null
  }
  if (typeof formatted === 'string' && formatted !== '' && !formatted.includes('[object')) return ID.test(formatted) ? null : formatted
  return typeof value === 'object' && value !== null ? null : ID.test(raw) ? null : raw
}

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
  readonly api: GridApi<T>
  readonly node: IRowNode<T> | null
  readonly colId: string
  readonly header: string | undefined
  readonly params: unknown
  readonly now: unknown
  readonly next: unknown
}

/** The row by its first column that is a plain word or number (its number, its code), so that two questions are told apart. */
function rowWords<T>(api: GridApi<T>, node: IRowNode<T> | null, but: string): string {
  if (!node) return ''
  for (const column of api.getAllDisplayedColumns()) {
    if (column.getColId() === but) continue
    const says: unknown = api.getCellValue({ rowNode: node, colKey: column.getColId(), from: 'data' })
    if ((typeof says === 'string' && says.trim() !== '' && says.length <= 60) || typeof says === 'number') return String(says)
  }
  return ''
}

/**
 * The rule of a typed cell for the grid's own editors, once for every list (the list frame has it; a grid outside it asks for it itself): while an editor is open the grid reads its rows again, and what is typed goes with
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
  /**
   * The questions that stand, by cell. Only the same cell opened again takes its own away: whoever goes on with Tab to the next cell still reads it, with the
   * words they typed.
   */
  const bars = useRef(new Map<string, () => void>()).current
  const endBar = useCallback(
    (key: string) => {
      bars.get(key)?.()
      bars.delete(key)
    },
    [bars],
  )
  useEffect(
    () => () => {
      for (const end of bars.values()) end()
      bars.clear()
    },
    [bars],
  )

  const ask = useCallback(
    (typed: Typed<T> & { readonly key: string }) => {
      const { api, node, colId, header, params, now, next, key } = typed
      endBar(key)
      const what = [header ?? colId, rowWords(api, node, colId)].filter(Boolean).join(' · ')
      const options = typeof params === 'object' && params !== null && 'options' in params ? params.options : undefined
      const says = readerWords(now, options, node ? api.getCellValue({ rowNode: node, colKey: colId, useFormatter: true, from: 'data' }) : undefined)
      toast(
        <TheirsBar
          said={says === null ? t('other', { what }) : says.trim() === '' ? t('emptied', { what }) : t('changed', { what, now: says })}
          mine={t('mine')}
          theirs={t('theirs')}
          keys={false}
          onMine={() => {
            bars.delete(key)
            const row = (node?.id ? api.getRowNode(node.id) : null) ?? node
            if (!row || api.isDestroyed()) return
            // The question may have stood for minutes: a third person's words are asked about too.
            const today: unknown = api.getCellValue({ rowNode: row, colKey: colId, from: 'data' })
            if (!sameSaid(words(today), words(now))) return ask({ ...typed, now: today })
            passed.current = key
            cells.knows(key, words(next))
            row.setDataValue(colId, next as never)
            passed.current = null
          }}
          onTheirs={() => void bars.delete(key)}
          onReady={(over) => void bars.set(key, over)}
        />,
        'danger',
        { duration: STANDS_MS },
      )
    },
    [bars, cells, endBar, t, toast],
  )

  /** True: not written, it is asked. */
  const holds = useCallback(
    (typed: Typed<T>): boolean => {
      const { node, colId, now, next } = typed
      if (!node?.id) return false
      const key = `${node.id}:${colId}`
      if (passed.current === key) return false
      const { seen } = cells.ended(key, words(now))
      if (seen.some((one) => sameSaid(one, words(now))) || sameSaid(words(next), words(now))) {
        cells.knows(key, words(next))
        return false
      }
      ask({ ...typed, key })
      return true
    },
    [ask, cells],
  )

  const columnParams = useRef(new Map<string, unknown>())
  const guarded = useMemo(
    () =>
      columns.map((column): ColDef<T> => {
        // A column without an editor of its own has the grid's text editor.
        if (!column.editable || column.cellEditorSelector) return column
        const { cellEditorParams: own, valueSetter } = column
        const id = column.colId ?? (typeof column.field === 'string' ? column.field : '')
        columnParams.current.set(id, own)
        return {
          ...column,
          cellEditorParams: (params: EditorParams<T>) => {
            if (params.node.id) {
              const key = `${params.node.id}:${params.column.getColId()}`
              endBar(key)
              cells.began(key, words(params.value))
            }
            return typeof own === 'function' ? own(params) : own
          },
          ...(typeof valueSetter === 'function'
            ? {
                valueSetter: (params: ValueSetterParams<T>) =>
                  holds({ api: params.api, node: params.node, colId: params.column.getColId(), header: params.colDef.headerName, params: own, now: params.oldValue, next: params.newValue }) ? false : valueSetter(params),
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
      return holds({ api, node, colId: column.getColId(), header: event.colDef.headerName, params: columnParams.current.get(column.getColId()), now: api.getCellValue({ rowNode: node, colKey: column.getColId(), from: 'data' }), next: event.newValue })
    },
    [holds],
  )
  return { columns: guarded, asks }
}
