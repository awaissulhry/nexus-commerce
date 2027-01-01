'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { gridGeometry, type ColDef, type ColGroupDef, type GridApi, type NexusGridProps } from '@nexus/ui/grid'
import { NexusGrid } from '#table'
import { cutsAState, evened, fitBeside, inCells, LEAST_ROOM, longestOf, pageIsRight, type Longest } from './fit'
import { measureColumns } from './measure'
import { buttonsKeepTheirKeys } from '../grid-keys/own-keys'
import { plainCellsPress } from '../../list-frame/w2b/cell-keys'
import { oneStop } from '../one-stop/one-stop'
import { letRowsStand } from './rows-stand'
import { useStillCells } from './still-cells'
import './grid-fit.css'

type Def<T> = ColDef<T> | ColGroupDef<T>
const isGroup = <T,>(def: Def<T>): def is ColGroupDef<T> => 'children' in def
const leaves = <T,>(defs: readonly Def<T>[]): ColDef<T>[] => defs.flatMap((def) => (isGroup(def) ? leaves(def.children) : [def]))
const idOf = <T,>(def: ColDef<T>): string => def.colId ?? (typeof def.field === 'string' ? def.field : '')
/** A column that nobody can size keeps the page's width. */
const isFixed = <T,>(def: ColDef<T> | undefined): boolean => !def || def.resizable === false || (def.minWidth !== undefined && def.minWidth === def.maxWidth)
/** What the page asks for at least: a column that stretches starts at its least width. */
const askedOf = <T,>(def: ColDef<T>, now: number): number => (def.flex ? (def.minWidth ?? 100) : Math.max(def.minWidth ?? 0, def.width ?? def.initialWidth ?? now))
/** The padding of a column's cells as they stand now. */
const airOf = (wrap: HTMLElement, id: string): number => {
  const cell = wrap.querySelector(`.ag-row:not(.fw-fit-bench) .ag-cell[col-id="${CSS.escape(id)}"]`)
  if (!cell) return 0
  const { paddingLeft, paddingRight } = getComputedStyle(cell)
  return (Number.parseFloat(paddingLeft) || 0) + (Number.parseFloat(paddingRight) || 0)
}
const TURNS = 5
const SELECTION_COLUMN = 'ag-Grid-SelectionColumn'
/** The least a column may be set to while a list is tight; how narrow it really gets is `fitWidths`. */
const LOOSE = 40
const loosened = <T,>(defs: readonly Def<T>[]): Def<T>[] =>
  defs.map((def) => (isGroup(def) ? { ...def, children: loosened(def.children) } : isFixed(def) ? { ...def, resizable: false, maxWidth: undefined } : { ...def, maxWidth: undefined, ...(def.minWidth && def.minWidth > LOOSE ? { minWidth: LOOSE } : {}) }))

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
export function FitGrid<T>({
  cellsPress = false,
  tabInRow = false,
  ...props
}: NexusGridProps<T> & {
  /** Enter on a cell that does not edit presses its button, as in the shared list (a table that draws no list frame around itself). */
  cellsPress?: boolean
  /** Tab walks the fields of one row and then leaves (lib/one-stop `inRow`). */
  tabInRow?: boolean
}) {
  const { defaultColDef } = props
  const columnDefs = useStillCells(props.columnDefs)
  const everyColumn = useMemo(() => (defaultColDef?.suppressKeyboardEvent ? defaultColDef : { ...defaultColDef, suppressKeyboardEvent: buttonsKeepTheirKeys }), [defaultColDef])
  const given = useRef(props)
  given.current = props
  const api = useRef<GridApi<T> | null>(null)
  const cells = useRef(cellsPress)
  const inRow = useRef(tabInRow)
  const [tight, setTight] = useState(() => surelyTight((columnDefs ?? []) as Def<T>[], !!props.rowSelection))
  const [bornTight] = useState(tight)
  const byHand = useRef(false)
  /** The width of a column the page says nothing about: the one it had at first. */
  const began = useRef(new Map<string, number>())
  /** The columns whose width is from here. */
  const ours = useRef(new Set<string>())
  /** The page's own widths are good after all: they are put back once, when the grid has the page's columns again. */
  const goesBack = useRef(false)
  /** How often it was fitted since the page last changed something: it rests after a few, whatever the cells do. */
  const turns = useRef(0)
  const lastWidth = useRef(0)
  /** The widest scroll bar this list has had. With the page's widths its rows may be higher and bring the bar, with the shared ones it goes: the page's
   * widths come back only when they are good beside the bar too, or the list would jump to and fro. */
  const barOnce = useRef(0)
  /** All columns stood in the card at the last fit. More rows may bring a scroll bar with room of its own: then they share what is left. */
  const stood = useRef(false)
  const frame = useRef(0)
  const drawn = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const longest = useRef(new Map<string, Longest>())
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
    // A column that the page pins now (its money, in a wide card) is the page's again, with the width the page gives it.
    const pinnedAgain = shown.filter((column) => column.getPinned() && ours.current.has(column.getColId()))
    if (pinnedAgain.length > 0) {
      for (const column of pinnedAgain) ours.current.delete(column.getColId())
      grid.applyColumnState({ state: pinnedAgain.map((column) => ({ colId: column.getColId(), width: askedOf(own.get(column.getColId()) ?? {}, began.current.get(column.getColId()) ?? column.getActualWidth()), flex: null })) })
    }
    const pinned = shown.filter((column) => column.getPinned()).reduce((total, column) => total + column.getActualWidth(), 0)
    const bar = Number.parseFloat(getComputedStyle(box.closest('.ag-root') ?? wrap).getPropertyValue('--ag-internal-pinned-right-sticky-offset')) || 0
    // A pinned column may leave next to nothing on a phone. The others take their widths all the same and slide beside it: left as they are they would
    // stand at the least width of a tight list, and "2.50" read "2.".
    const room = Math.max(LEAST_ROOM, Math.floor(box.clientWidth - pinned - bar))
    if (middle.length === 0) return
    barOnce.current = Math.max(barOnce.current, bar)
    const measured = measureColumns(wrap, middle.map((column) => column.getColId()))
    const columns = middle.map((column) => {
      const id = column.getColId()
      const def = own.get(id)
      const seen = measured.get(id)
      const air = airOf(wrap, id)
      const words = longestOf(longest.current.get(id), seen, air)
      longest.current.set(id, words)
      const long = inCells(words, air)
      const head = seen?.head ?? 0
      const fixed = isFixed(def)
      const most = fixed ? Number.POSITIVE_INFINITY : (def?.maxWidth ?? Number.POSITIVE_INFINITY)
      if (!began.current.has(id)) began.current.set(id, column.getActualWidth())
      // A shared list lets a column be wider than its page says; what the page gives it is still no more than that.
      const first = Math.min(began.current.get(id)!, def?.maxWidth ?? Number.POSITIVE_INFINITY)
      // A column that nobody can size keeps the page's width, unless its own head does not fit in it ("Picture").
      const width = id === SELECTION_COLUMN ? column.getActualWidth() : fixed ? (def?.width ?? def?.initialWidth ?? def?.maxWidth ?? def?.minWidth ?? first) : askedOf(def!, first)
      const asked = id === SELECTION_COLUMN ? width : Math.max(width, Math.min(head, most))
      return { id, asked, width, ...long, says: (def?.context as { readonly says?: boolean } | undefined)?.says === true, flex: fixed ? 0 : (def?.flex ?? 0), head: id === SELECTION_COLUMN ? 0 : Math.min(head, most), fixed, need: Math.max(seen?.need || asked, long.state, long.number), most, least: Math.max(seen ? Math.max(seen.least, seen.stiff ? Math.min(asked, seen.need) : 0) : asked, long.state, long.number) }
    })
    const frameOf = wrap.closest('.fw-fit')
    // Asked of the page's words and the room alone, in both directions: a card that was narrow for a moment leaves nothing behind.
    // Where only a state is cut, the page's widths stay but for what stands empty in them.
    const heads = pageIsRight(columns, room)
    const right = heads && !cutsAState(columns, room)
    if (!now.current.tight) {
      if (!right) setTight(true)
      else if (goesBack.current) {
        grid.applyColumnState({ state: columns.filter(({ id }) => id !== SELECTION_COLUMN).map(({ id, width, flex }) => ({ colId: id, width, flex: flex || null })) })
        frameOf?.setAttribute('data-fitted', '')
      }
      goesBack.current = false
      return
    }
    const later = room + bar - barOnce.current
    if (right && pageIsRight(columns, later) && !cutsAState(columns, later) && frameOf && !frameOf.hasAttribute('data-close')) {
      goesBack.current = true
      setTight(false)
      return
    }
    const inRoom = middle.reduce((total, column) => total + column.getActualWidth(), 0) <= room
    if (onlyCut && middle.every((column, at) => column.getActualWidth() >= columns[at]!.least - 1) && (inRoom || !stood.current)) return
    // A state is cut in the page's widths: it gets what stands empty in them. A list that slides (its cells stand closer) keeps its shared widths.
    const empty = heads && !right && !frameOf?.hasAttribute('data-close')
    const { widths, fits } = empty ? { widths: evened(columns, room), fits: true } : fitBeside(columns, box.clientWidth, pinned, bar)
    stood.current = fits
    if (!fits && frameOf && !frameOf.hasAttribute('data-close')) {
      // Before a column goes beyond the edge the cells stand a little closer, and all is measured once more.
      frameOf.setAttribute('data-close', '')
      soonRef.current()
      return
    }
    const changed = middle.filter((column) => Math.abs(column.getActualWidth() - widths.get(column.getColId())!) >= 1)
    if (changed.length > 0 && turns.current++ < TURNS) {
      for (const { id } of columns) if (id !== SELECTION_COLUMN) ours.current.add(id)
      grid.applyColumnState({ state: middle.filter((column) => column.getColId() !== SELECTION_COLUMN).map((column) => ({ colId: column.getColId(), width: widths.get(column.getColId())!, flex: null })) })
    }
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
    if (tight || goesBack.current) soon()
  }, [tight, columnDefs, soon])
  const rows = props.rowData
  const seenRows = useRef(rows)
  useEffect(() => {
    if (seenRows.current === rows) return
    seenRows.current = rows
    turns.current = 0
    if (api.current && !api.current.isDestroyed()) letRowsStand(api.current.getGridId())
    soon(true)
    // And once more when the new cells are drawn: a state may have become longer in its place.
    clearTimeout(drawn.current)
    drawn.current = setTimeout(() => soon(true), DRAWN_MS)
  }, [rows, soon])
  useEffect(() => {
    // The words are wider in the real letters than in the ones that stood in for them.
    void document.fonts?.ready.then(() => {
      longest.current.clear()
      soon()
    })
    return () => {
      cancelAnimationFrame(frame.current)
      // A list that is put away and shown again looks once more: a look that was called off never comes.
      frame.current = 0
      clearTimeout(drawn.current)
    }
  }, [soon])

  /** "Compact" and "Spacious" of the columns menu: a compact head has one line, so a list that keeps the widths of two lines cuts it. */
  const density = useRef<MutationObserver | undefined>(undefined)
  const watchDensity = useCallback(
    (grid: HTMLElement | null) => {
      const said = grid?.closest('[data-density]')
      density.current?.disconnect()
      if (!said || typeof MutationObserver === 'undefined') return
      density.current = new MutationObserver(() => {
        turns.current = 0
        said.closest('.fw-fit')?.removeAttribute('data-close')
        soon()
      })
      density.current.observe(said, { attributes: true, attributeFilter: ['data-density'] })
    },
    [soon],
  )
  useEffect(() => () => density.current?.disconnect(), [])

  // The page's own handlers, first; the same functions for the life of the grid.
  const watch = useMemo(
    (): Pick<NexusGridProps<T>, 'onGridReady' | 'onFirstDataRendered' | 'onGridSizeChanged' | 'onDisplayedColumnsChanged' | 'onColumnResized'> => ({
      onGridReady: (event) => {
        api.current = event.api
        given.current.onGridReady?.(event)
        const wrap = document.querySelector<HTMLElement>(`[grid-id="${event.api.getGridId()}"]`)
        const editing = () => !event.api.isDestroyed() && event.api.getEditingCells().length > 0
        oneStop(wrap, editing, inRow.current)
        if (wrap && cells.current) plainCellsPress<T>(wrap, () => ({ api: () => event.api, edits: () => false }))
        watchDensity(wrap)
        soon()
      },
      onFirstDataRendered: (event) => {
        given.current.onFirstDataRendered?.(event)
        // Its rows take their own room now (list-frame.css keeps it until here).
        document.querySelector(`[grid-id="${event.api.getGridId()}"]`)?.closest('.fw-fit')?.setAttribute('data-drawn', '')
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
    [soon, watchDensity],
  )

  // No sliding: the columns stand in their new places at once, not a moment later under the eye.
  return <NexusGrid<T> suppressColumnVirtualisation suppressColumnMoveAnimation {...props} className={['fw-fit', bornTight ? 'wait' : '', props.className ?? ''].filter(Boolean).join(' ')} columnDefs={defs} defaultColDef={everyColumn} {...watch} />
}
