/**
 * Room for the numbers: a number is never cut, so a column of numbers grows to the longest one of the page of rows (a name
 * keeps its dots). It is measured before the grid is drawn, in one go, with the same letters: nothing moves afterwards.
 */
import type { ColDef } from '@/design-system/grid'
import type { Draw, Drawn } from './dom'
import type { Row } from './rows'

export type RoomCol = ColDef<Row> & { children?: RoomCol[] }
export interface RoomContext { value?: (r: Row) => unknown; draw?: Draw<Row>; right?: boolean; yields?: number }

/** The rows whose cell can be the widest of its column: the biggest and the smallest number, the longest words. */
export function widest(rows: readonly Row[], value: (r: Row) => unknown): Row[] {
  let max: Row | null = null, min: Row | null = null, words: Row | null = null, hi = -Infinity, lo = 0, most = 0
  for (const r of rows) {
    const v = value(r)
    if (typeof v === 'number') { if (v > hi) { hi = v; max = r } if (v < lo) { lo = v; min = r } } else if (typeof v === 'string' && v.length > most) { most = v.length; words = r }
  }
  return [max, min, words].filter((r): r is Row => !!r)
}

/** The sides of a cell (and of the button in it) and of a head, and the arrow of the column that gives the order. */
const CELL = 32, HEAD = 30, ARROW = 24

/** What each column of numbers needs, in px. */
export function roomFor(cols: readonly RoomCol[], rows: readonly Row[], totals: readonly Row[]): Record<string, number> {
  if (typeof document === 'undefined' || !rows.length) return {}
  const box = document.createElement('div'), of: Array<{ id: string; el: HTMLElement; more: number }> = []
  box.className = 'am-measure'
  const put = (id: string, x: Drawn, more: number, cls: string) => { if (x == null) return; const el = document.createElement('div'); el.className = cls; el.append(x); box.append(el); of.push({ id, el, more }) }
  for (const c of cols) {
    const { value, draw, right } = (c.context ?? {}) as RoomContext
    if (!right || !value || !draw || !c.colId || c.hide) continue
    put(c.colId, c.headerName ?? '', HEAD + (c.sort ? ARROW : 0), 'hd')
    for (const r of [...widest(rows, value), ...totals]) put(c.colId, draw(r), CELL, 'am-cell')
  }
  document.body.append(box)
  const need: Record<string, number> = {}
  for (const { id, el, more } of of) need[id] = Math.max(need[id] ?? 0, Math.ceil(el.getBoundingClientRect().width) + more)
  box.remove()
  return need
}

/** The columns with that room; a width that a person dragged stays. */
export function withRoom<C extends RoomCol>(cols: readonly C[], need: Readonly<Record<string, number>>, own: Readonly<Record<string, number>> = {}): C[] {
  return cols.map((c) => {
    if (c.children) return { ...c, children: withRoom(c.children, need, own) }
    const n = c.colId ? need[c.colId] : undefined
    return n && !own[c.colId!] && typeof c.width === 'number' && n > c.width ? { ...c, width: n } : c
  })
}

/** The column with the ticks. */
const TICKS = 44
/** No room for all columns: those that may step out do, one after the other, so that nothing at the right edge is cut in half. */
export function stepOut<C extends RoomCol>(cols: readonly C[], room: number | null): C[] {
  const all = [...cols], yields = (c: C) => (c.context as RoomContext | undefined)?.yields
  if (!room) return all
  const wide = () => all.reduce((n, c) => n + (c.hide ? 0 : Math.max(c.width ?? 0, c.minWidth ?? 0)), TICKS)
  for (const next of all.filter((c) => yields(c) && !c.hide).sort((a, b) => yields(a)! - yields(b)!)) { if (wide() <= room) break; all[all.indexOf(next)] = { ...next, hide: true } }
  return all
}
