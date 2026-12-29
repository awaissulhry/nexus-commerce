import { useEffect, useRef, type RefObject } from 'react'
import { CELL_CONTROL, FORM_FIELD, readGridKey, type ReadKeyAction } from '@nexus/ui/grid/readGridKeys'
import { controlBeside } from '../lines-grid/leave-grid'

/**
 * A list is ONE stop of the Tab key: Tab goes into it, the arrows move inside, Tab goes on to what comes after. The design system does so for a grid
 * that only reads; a grid with one cell that can be edited is a spreadsheet to it, and Tab went from cell to cell: 1,550 presses to get past the
 * orders. Here such a grid leaves by Tab too. While a cell is being typed in, Tab saves it and goes to the next cell, as in every sheet.
 */
export interface TabFacts {
  readonly shift: boolean
  /** A cell is being typed in, or the focus is in a field of the grid (a filter). */
  readonly typing: boolean
  /** Cells of the grid hold fields: it is a form. */
  readonly form: boolean
  readonly on: 'cell' | 'control' | 'header' | 'other'
  readonly controls: number
  readonly index: number
}

/** Tab on a list: out of it, or from one button of a cell to the next; null: the key is not ours. */
export function tabOn(facts: TabFacts): ReadKeyAction | null {
  if (facts.typing) return null
  return readGridKey({ key: 'Tab', shift: facts.shift, modifier: false, composing: false, prevented: false, on: facts.on, selectionCell: false, ownKeys: false, controls: facts.controls, index: facts.index, buttonLike: false, checkbox: false, formGrid: facts.form, opensRows: false })
}

const FIELD_IN_CELL = FORM_FIELD.split(', ').map((field) => `.ag-cell ${field}`).join(', ')
const seen = (element: HTMLElement): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'

/** Nothing on the page comes after (or before) the grid: the browser goes on from its edge by itself, to its own bar. */
function goOnFromTheEdge(grid: HTMLElement, back: boolean): void {
  const edge = document.createElement('span')
  edge.tabIndex = -1
  if (back) grid.before(edge)
  else grid.after(edge)
  edge.focus({ preventScroll: true })
  setTimeout(() => edge.remove())
}

/** The cells of the row a cell stands in, from the first to the last, also those of the pinned sides. */
const cellsOfRow = (grid: HTMLElement, cell: HTMLElement): HTMLElement[] => {
  const at = cell.closest('[row-index]')?.getAttribute('row-index')
  return [...grid.querySelectorAll<HTMLElement>(`.ag-row[row-index="${at}"] .ag-cell`)].sort((a, b) => Number(a.getAttribute('aria-colindex')) - Number(b.getAttribute('aria-colindex')))
}

/**
 * The next thing of a row that takes the keyboard, from a cell or from one of them; null: the row has no more. `counts`: how many each cell holds, `cell`: where
 * the focus is, `inside`: which one of that cell (-1: the cell itself).
 */
export function nextInRow(counts: readonly number[], cell: number, inside: number, back: boolean): number | null {
  const before = counts.slice(0, cell).reduce((sum, count) => sum + count, 0)
  const to = inside < 0 ? (back ? before - 1 : before) : before + inside + (back ? -1 : 1)
  return to >= 0 && to < counts.reduce((sum, count) => sum + count, 0) ? to : null
}

const kept = new WeakSet<Element>()

/**
 * Makes the grids inside `root` one stop of Tab, for as long as `root` is on the page. `editing`: a cell is being typed in at this moment. A grid
 * that only reads has the design system's own keys, which come first; a grid whose cells hold fields is a form, and Tab walks its fields.
 *
 * `inRow`: a long list where each row can be changed at once (a class to pick, a tick), and nobody fills in the whole of it. Tab walks what one row holds and
 * then goes on: it took 131 presses to get past the defects of a factory, one for every box of every row.
 */
export function oneStop(root: HTMLElement | null | undefined, editing: () => boolean, inRow = false): void {
  if (!root || kept.has(root)) return
  kept.add(root)
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target as HTMLElement | null
    const grid = target?.closest?.<HTMLElement>('.ag-root-wrapper')
    // A list without a row shows words and a button in its place: Tab goes there as on any page.
    if (!target || !grid || target.closest('.ag-popup') || !grid.querySelector('.ag-row')) return
    const cell = target.closest<HTMLElement>('.ag-cell, .ag-full-width-row')
    if (inRow && cell && !editing()) {
      const cells = cellsOfRow(grid, cell).map((one) => ({ one, holds: [...one.querySelectorAll<HTMLElement>(CELL_CONTROL)].filter(seen) }))
      const at = cells.findIndex(({ one }) => one === cell)
      const next = nextInRow(cells.map(({ holds }) => holds.length), at, cells[at]?.holds.findIndex((control) => control === target || control.contains(target)) ?? -1, event.shiftKey)
      const to = next === null ? controlBeside(grid, event.shiftKey) : cells.flatMap(({ holds }) => holds)[next]
      event.stopPropagation()
      if (!to) return goOnFromTheEdge(grid, event.shiftKey)
      event.preventDefault()
      return to.focus()
    }
    const controls = cell ? [...cell.querySelectorAll<HTMLElement>(CELL_CONTROL)].filter(seen) : []
    const action = tabOn({
      shift: event.shiftKey,
      typing: editing() || target.closest(FORM_FIELD) !== null,
      form: grid.querySelector(FIELD_IN_CELL) !== null,
      on: cell ? (target === cell ? 'cell' : 'control') : target.closest('.ag-header') ? 'header' : 'other',
      controls: controls.length,
      index: controls.findIndex((control) => control === target || control.contains(target)),
    })
    if (!action) return
    event.stopPropagation()
    const to = action.do === 'leave' ? controlBeside(grid, action.back) : action.do === 'control' ? controls[action.to] : cell
    if (!to) return goOnFromTheEdge(grid, event.shiftKey)
    event.preventDefault()
    to.focus()
  }, true)
}

/** The same for a page that draws the design system's grid itself: `around` holds it. */
export function useOneStop(around: RefObject<HTMLElement | null>, editing: () => boolean): void {
  const latest = useRef(editing)
  latest.current = editing
  useEffect(() => oneStop(around.current, () => latest.current()), [around])
}
