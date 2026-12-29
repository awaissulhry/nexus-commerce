'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { gridGeometry, NexusGrid, type ColDef, type ColGroupDef, type GridApi, type NexusGridProps } from '@nexus/ui/grid'
import { fitWidths } from './fit'
import { measureColumns } from './measure'
import { letRowsStand } from './rows-stand'
import './grid-fit.css'

type Def<T> = ColDef<T> | ColGroupDef<T>
const isGroup = <T,>(def: Def<T>): def is ColGroupDef<T> => 'children' in def
const leaves = <T,>(defs: readonly Def<T>[]): ColDef<T>[] => defs.flatMap((def) => (isGroup(def) ? leaves(def.children) : [def]))
const idOf = <T,>(def: ColDef<T>): string => def.colId ?? (typeof def.field === 'string' ? def.field : '')
/** A column that nobody can size keeps the page's width. */
const isFixed = <T,>(def: ColDef<T> | undefined): boolean => !def || def.resizable === false || (def.minWidth !== undefined && def.minWidth === def.maxWidth)
/** What the page asks for at least: a column that stretches starts at its least width. */
const askedOf = <T,>(def: ColDef<T>, now: number): number => (def.flex ? (def.minWidth ?? 100) : Math.max(def.minWidth ?? 0, def.width ?? def.initialWidth ?? now))
const TURNS = 5
const SELECTION_COLUMN = 'ag-Grid-SelectionColumn'
/** The least a column may be set to while a list is tight; how narrow it really gets is `fitWidths`. */
const LOOSE = 40
/** Less room than this is no room to share: the columns are as wide as with this much, and the list slides. */
const LEAST_ROOM = 120
const loosened = <T,>(defs: readonly Def<T>[]): Def<T>[] =>
  defs.map((def) => (isGroup(def) ? { ...def, children: loosened(def.children) } : isFixed(def) ? { ...def, resizable: false, maxWidth: undefined } : !def.minWidth || def.minWidth <= LOOSE ? def : { ...def, minWidth: LOOSE }))

/** Beside a list stand at least the menu and the margins of its page. */
const AROUND = 130
/** Before anything is drawn: the page asks for more than the whole window has. Then the first picture is the right one already. */
const surelyTight = <T,>(defs: readonly Def<T>[], ticks: boolean): boolean =>
  typeof window !== 'undefined' && leaves(defs).reduce((total, def) => total + (def.hide || def.initialHide ? 0 : askedOf(def, 200)), ticks ? gridGeometry.selectColW : 0) > window.innerWidth - AROUND
/** The cells are drawn a moment after their row. */
const DRAWN_MS = 120

/**
 * A list of the factory: the design system's grid, whose columns stand in the card (Owner 2026-12-24). Where the widths of the page do not
 * all fit, the columns share the room (./fit). A list that fits is not touched, and from the moment a person drags a column the widths are theirs.
 */
export function FitGrid<T>(props: NexusGridProps<T>) {
  const { columnDefs } = props
  const given = useRef(props)
  given.current = props
  const api = useRef<GridApi<T> | null>(null)
  const [tight, setTight] = useState(() => surelyTight((columnDefs ?? []) as Def<T>[], !!props.rowSelection))
  const [bornTight] = useState(tight)
  const byHand = useRef(false)
  const stiff = useRef(new Set<string>())
  /** How often it was fitted since the page last changed something: it rests after a few, whatever the cells do. */
  const turns = useRef(0)
  const lastWidth = useRef(0)
  /** All columns stood in the card at the last fit. More rows may bring a scroll bar with room of its own: then they share what is left. */
  const stood = useRef(false)
  const frame = useRef(0)
  const drawn = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const defs = useMemo(() => (tight && columnDefs ? loosened(columnDefs as Def<T>[]) : columnDefs), [tight, columnDefs])
  const now = useRef({ tight, columnDefs })
  now.current = { tight, columnDefs }

  /** `onlyCut`: other rows came. The widths stay as they are, unless a chip, a number or a head is cut by them now. */
  const soonRef = useRef<() => void>(() => undefined)
  const fit = useCallback((onlyCut = false) => {
    const grid = api.current
    if (!grid || grid.isDestroyed() || byHand.current || typeof document === 'undefined') return
    const wrap = document.querySelector<HTMLElement>(`[grid-id="${grid.getGridId()}"]`)
    const box = wrap?.querySelector<HTMLElement>('.ag-grid-viewport')
    if (!wrap || !box || box.clientWidth === 0) return
    // No row is drawn yet: there is nothing to measure.
    if (given.current.rowData?.length && !wrap.querySelector('.ag-cell')) return
    const shown = grid.getAllDisplayedColumns()
    const own = new Map(leaves((now.current.columnDefs ?? []) as Def<T>[]).map((def) => [idOf(def), def]))
    const middle = shown.filter((column) => !column.getPinned())
    const pinned = shown.filter((column) => column.getPinned()).reduce((total, column) => total + column.getActualWidth(), 0)
    const bar = Number.parseFloat(getComputedStyle(box.closest('.ag-root') ?? wrap).getPropertyValue('--ag-internal-pinned-right-sticky-offset')) || 0
    // A pinned column may leave next to nothing on a phone. The others take their widths all the same and slide beside it: left as they are they would
    // stand at the least width of a tight list, and "2.50" read "2.".
    const room = Math.max(LEAST_ROOM, Math.floor(box.clientWidth - pinned - bar))
    if (middle.length === 0) return
    const measured = measureColumns(wrap, middle.map((column) => column.getColId()), stiff.current)
    const columns = middle.map((column) => {
      const id = column.getColId()
      const def = own.get(id)
      const seen = measured.get(id)
      const head = seen?.head ?? 0
      const fixed = isFixed(def)
      const most = fixed ? Number.POSITIVE_INFINITY : (def?.maxWidth ?? Number.POSITIVE_INFINITY)
      // A column that nobody can size keeps the page's width, unless its own head does not fit in it ("Picture").
      const asked = id === SELECTION_COLUMN ? column.getActualWidth() : Math.max(fixed ? (def?.width ?? def?.initialWidth ?? def?.maxWidth ?? def?.minWidth ?? column.getActualWidth()) : askedOf(def!, column.getActualWidth()), Math.min(head, most))
      return { id, asked, head, fixed, need: seen?.need || asked, most, least: seen ? Math.max(seen.least, seen.stiff ? Math.min(asked, seen.need) : 0) : asked }
    })
    const wrong = middle.some((column, at) => column.getColId() !== SELECTION_COLUMN && column.getActualWidth() < Math.min(columns[at]!.head, columns[at]!.asked) - 1)
    if (!now.current.tight && !wrong && columns.reduce((total, column) => total + column.asked, 0) <= room) return
    if (!now.current.tight) {
      setTight(true)
      return
    }
    const inRoom = middle.reduce((total, column) => total + column.getActualWidth(), 0) <= room
    if (onlyCut && middle.every((column, at) => column.getActualWidth() >= columns[at]!.least - 1) && (inRoom || !stood.current)) return
    const { widths, fits } = fitWidths(columns, room)
    stood.current = fits
    const frameOf = wrap.closest('.fw-fit')
    if (!fits && frameOf && !frameOf.hasAttribute('data-close')) {
      // Before a column goes beyond the edge the cells stand a little closer, and all is measured once more.
      frameOf.setAttribute('data-close', '')
      soonRef.current()
      return
    }
    const changed = middle.filter((column) => Math.abs(column.getActualWidth() - widths.get(column.getColId())!) >= 1)
    if (changed.length > 0 && turns.current++ < TURNS) grid.applyColumnState({ state: middle.filter((column) => column.getColId() !== SELECTION_COLUMN).map((column) => ({ colId: column.getColId(), width: widths.get(column.getColId())!, flex: null })) })
    frameOf?.setAttribute('data-fitted', '')
  }, [])
  /** One look for all changes of this moment, before the next picture. */
  const looks = useRef({ all: false })
  const soon = useCallback((onlyCut = false) => {
    if (!onlyCut) looks.current.all = true
    if (frame.current !== 0) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const { all } = looks.current
      looks.current.all = false
      fit(!all)
    })
  }, [fit])
  soonRef.current = soon
  useLayoutEffect(() => {
    turns.current = 0
    if (tight) soon()
  }, [tight, columnDefs, soon])
  const rows = props.rowData
  const seenRows = useRef(rows)
  useEffect(() => {
    if (seenRows.current === rows) return
    seenRows.current = rows
    turns.current = 0
    if (api.current && !api.current.isDestroyed()) letRowsStand(api.current.getGridId())
    soon(true)
  }, [rows, soon])
  useEffect(() => {
    // The words are wider in the real letters than in the ones that stood in for them.
    void document.fonts?.ready.then(() => soon())
    return () => {
      cancelAnimationFrame(frame.current)
      // A list that is put away and shown again looks once more: a look that was called off never comes.
      frame.current = 0
      clearTimeout(drawn.current)
    }
  }, [soon])

  // The page's own handlers, first; the same functions for the life of the grid.
  const watch = useMemo(
    (): Pick<NexusGridProps<T>, 'onGridReady' | 'onFirstDataRendered' | 'onGridSizeChanged' | 'onDisplayedColumnsChanged' | 'onColumnResized'> => ({
      onGridReady: (event) => {
        api.current = event.api
        given.current.onGridReady?.(event)
        soon()
      },
      onFirstDataRendered: (event) => {
        given.current.onFirstDataRendered?.(event)
        soon()
        drawn.current = setTimeout(() => soon(), DRAWN_MS)
      },
      onGridSizeChanged: (event) => {
        given.current.onGridSizeChanged?.(event)
        // A new height is no reason, and may be the doing of the widths themselves.
        if (Math.abs(event.clientWidth - lastWidth.current) < 1) return
        turns.current = 0
        if (event.clientWidth > lastWidth.current) document.querySelector(`[grid-id="${event.api.getGridId()}"]`)?.closest('.fw-fit')?.removeAttribute('data-close')
        lastWidth.current = event.clientWidth
        soon()
      },
      onDisplayedColumnsChanged: (event) => {
        given.current.onDisplayedColumnsChanged?.(event)
        letRowsStand(event.api.getGridId())
        soon()
      },
      onColumnResized: (event) => {
        if (event.source === 'uiColumnResized') byHand.current = true
        given.current.onColumnResized?.(event)
        // The column of buttons takes the width of its widest row: the others have less room then. And a look at what stands out now.
        soon()
      },
    }),
    [soon],
  )

  // No sliding: the columns stand in their new places at once, not a moment later under the eye.
  return <NexusGrid<T> suppressColumnVirtualisation suppressColumnMoveAnimation {...props} className={['fw-fit', bornTight ? 'wait' : '', props.className ?? ''].filter(Boolean).join(' ')} columnDefs={defs} {...watch} />
}
