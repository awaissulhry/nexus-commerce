import { speaksOfPaying, wordsOfColumns, wordsOn } from '@nexus/factory-domain/documents/look/accounts'
import { DESIGN_LIMITS, fittedWidths, lockedColumn, lockOf, lookPlaceholders, mayStandIn, partRows, readyDesign, rowsOn, smallestSpan, smallestWidth, withWordsOf, type Cell, type DesignColumn, type LockReason, type Part, type PaperDesign, type ReadyLook, type Row, type Thing, type ThingKind, type ThingOf } from '@nexus/factory-domain/documents/look/design'
import { isOwnColumn, mainColumnOf, OFFERED_COLUMNS, PAPERS, takesOwnColumns, type LookColumnKey, type Paper } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { placeholdersIn } from '@nexus/factory-domain/templates/placeholders'

/**
 * The designer's rules, pure: each act takes a design and gives the next one (or the same, when it may not be done), so every step
 * can be undone by keeping the one before. A row has twelve steps; what is put or made bigger makes the others give room, down to
 * the room each needs to be read (`leastSpan`); nothing ever covers anything. What the paper must have can be moved, never taken off
 * (factory-domain lockOf, lockedColumn), nor made narrower than its smallest (smallestSpan, smallestWidth); the server checks the
 * same (designProblems).
 */

/** The fewest steps a thing keeps when the others need room: what a paper says keeps what it needs to be read. */
const MIN_SPAN = 2
const leastSpan = (cell: Pick<Cell, 'thing' | 'span'>): number => Math.max(smallestSpan(cell.thing.kind), Math.min(MIN_SPAN, cell.span))
const leastOf = (cells: readonly Pick<Cell, 'thing' | 'span'>[]): number => cells.reduce((sum, cell) => sum + leastSpan(cell), 0)

export type Selected = { readonly kind: 'thing'; readonly id: string } | { readonly kind: 'sheet'; readonly column: string | null } | null

/** Where a thing lands: a new row before the `index`-th row this paper shows (its number of rows: at the end), or in a row at a step. */
export type Target = { readonly part: Part; readonly index: number } | { readonly part: Part; readonly rowId: string; readonly at: number }

export interface Place {
  readonly part: Part
  readonly row: Row
  readonly cell: Cell
}

export const TOOLS = ['text', 'line', 'picture', 'space', 'pay', 'signature'] as const satisfies readonly ThingKind[]
export type Tool = (typeof TOOLS)[number]

// ── reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const PARTS: readonly Part[] = ['top', 'after', 'foot']

export function placeOf(design: PaperDesign, paper: Paper, id: string): Place | null {
  for (const part of PARTS) {
    for (const row of partRows(design, part, paper)) {
      const cell = row.cells.find((candidate) => candidate.thing.id === id)
      if (cell) return { part, row, cell }
    }
  }
  return null
}

/** The rows of a part as this paper shows them. */
export const shownRows = (design: PaperDesign, part: Part, paper: Paper): Row[] => rowsOn(partRows(design, part, paper), paper)
export const sheetOf = (design: PaperDesign, paper: Paper) => design.papers[paper].lines

/** A thing alone in its row that takes the rest of the page: nothing stands beside it. */
const fills = (row: Row): boolean => row.cells.some((cell) => cell.thing.kind === 'space')
/** Why it cannot be taken off here: under the lines this paper alone decides, elsewhere every paper it stands on; null: it can. */
export const lockHere = (place: Pick<Place, 'part' | 'cell'>, paper: Paper): LockReason | null => lockOf(place.cell.thing.kind, place.part === 'after' ? [paper] : (place.cell.thing.only ?? PAPERS))
export const mayTakeOff = (place: Place, paper: Paper): boolean => lockHere(place, paper) === null

const ids = (design: PaperDesign, paper: Paper): Set<string> => new Set([...design.top, ...design.foot, ...PAPERS.flatMap((other) => (other === paper ? [] : design.papers[other].after)), ...design.papers[paper].after].flatMap((row) => [row.id, ...row.cells.map((cell) => cell.thing.id)]))
/** A short id nothing in the design has: `text4`. */
function freshId(design: PaperDesign, paper: Paper, word: string): string {
  const taken = ids(design, paper)
  for (let count = 1; ; count += 1) if (!taken.has(`${word}${count}`)) return `${word}${count}`
}

// ── writing rows ─────────────────────────────────────────────────────────────────────────────────────────────────────

const withPart = (design: PaperDesign, part: Part, paper: Paper, rows: Row[]): PaperDesign =>
  part === 'after' ? { ...design, papers: { ...design.papers, [paper]: { ...design.papers[paper], after: rows } } } : { ...design, [part]: rows }

/** The index in the whole part of the `index`-th row this paper shows (rows of other papers alone stand between them). */
function wholeIndex(design: PaperDesign, part: Part, paper: Paper, index: number): number {
  const shown = shownRows(design, part, paper)
  const all = partRows(design, part, paper)
  const next = shown[index]
  if (next) return all.findIndex((row) => row.id === next.id)
  const last = shown.at(-1)
  return last ? all.findIndex((row) => row.id === last.id) + 1 : all.length
}

const withRow = (design: PaperDesign, part: Part, paper: Paper, row: Row): PaperDesign => withPart(design, part, paper, partRows(design, part, paper).map((candidate) => (candidate.id === row.id ? row : candidate)))

const byPlace = (cells: readonly Cell[]): Cell[] => [...cells].sort((a, b) => a.at - b.at)

/** Cells made to stand one after another in twelve steps, each at least its smallest: room is taken from the widest first. `keep`: gives none. */
function packed(cells: readonly Cell[], keep: string): Cell[] {
  const spans = new Map(cells.map((cell) => [cell.thing.id, cell.span]))
  let over = cells.reduce((sum, cell) => sum + cell.span, 0) - 12
  while (over > 0) {
    const widest = cells.filter((cell) => spans.get(cell.thing.id)! > leastSpan(cell)).sort((a, b) => (a.thing.id === keep ? 1 : 0) - (b.thing.id === keep ? 1 : 0) || spans.get(b.thing.id)! - spans.get(a.thing.id)!)[0]
    if (!widest) break
    spans.set(widest.thing.id, spans.get(widest.thing.id)! - 1)
    over -= 1
  }
  let from = 0
  const total = cells.reduce((sum, cell) => sum + spans.get(cell.thing.id)!, 0)
  return cells.map((cell, index) => {
    const span = spans.get(cell.thing.id)!
    const after = cells.slice(index).reduce((sum, other) => sum + spans.get(other.thing.id)!, 0)
    // It stays where it stood when it can; else as far right as leaves room for what follows.
    const at = total >= 12 ? from : Math.min(Math.max(cell.at, from), 12 - after)
    from = at + span
    return { ...cell, at, span }
  })
}

/** Whether another thing may stand in this row. */
export const mayJoin = (row: Row, kind: ThingKind): boolean => kind !== 'space' && !fills(row) && row.cells.length < DESIGN_LIMITS.beside && leastOf(row.cells) + Math.max(MIN_SPAN, smallestSpan(kind)) <= 12

/** A cell put into a row at a step; the others give room. */
function joined(row: Row, cell: Cell, at: number): Row {
  const others = byPlace(row.cells)
  const place = others.filter((other) => other.at + other.span / 2 <= at).length
  const free = 12 - others.reduce((sum, other) => sum + other.span, 0)
  const least = leastSpan(cell)
  const wanted: Cell = { ...cell, at: Math.max(0, Math.min(at, 12 - least)), span: Math.max(least, Math.min(cell.span, Math.max(free, Math.floor(12 / (others.length + 1))))) }
  return { ...row, cells: packed([...others.slice(0, place), wanted, ...others.slice(place)], wanted.thing.id) }
}

const without = (rows: readonly Row[], id: string): Row[] => rows.map((row) => ({ ...row, cells: row.cells.filter((cell) => cell.thing.id !== id) })).filter((row) => row.cells.length > 0)

export const mayLand = (design: PaperDesign, paper: Paper, kind: ThingKind, target: Target): boolean => {
  if (!mayStandIn(kind, target.part)) return false
  if (!('rowId' in target)) return true
  const row = partRows(design, target.part, paper).find((candidate) => candidate.id === target.rowId)
  return row !== undefined && mayJoin(row, kind)
}

function landed(design: PaperDesign, paper: Paper, cell: Cell, target: Target): PaperDesign {
  const rows = [...partRows(design, target.part, paper)]
  if ('rowId' in target) return withRow(design, target.part, paper, joined(rows.find((row) => row.id === target.rowId)!, cell, target.at))
  rows.splice(wholeIndex(design, target.part, paper, target.index), 0, { id: freshId(design, paper, 'row'), cells: [cell] })
  return withPart(design, target.part, paper, rows)
}

/** A design and the thing the act was about (its id may be a new one: ids are one paper's own). */
export interface Acted {
  readonly design: PaperDesign
  readonly id: string
}

/**
 * Pulled to another place. In its own row it moves along the steps; anywhere else its row closes behind it. The top and the foot are
 * every paper's: what comes there from under this paper's lines stands on this paper alone, and what goes under this paper's lines
 * from there stays where it was on the others.
 */
export function moveThing(design: PaperDesign, paper: Paper, id: string, target: Target): Acted {
  const stays: Acted = { design, id }
  const from = placeOf(design, paper, id)
  if (!from || !mayStandIn(from.cell.thing.kind, target.part)) return stays
  if ('rowId' in target && target.rowId === from.row.id) {
    const others = from.row.cells.filter((cell) => cell.thing.id !== id)
    const row = others.length === 0 ? { ...from.row, cells: [{ ...from.cell, at: Math.max(0, Math.min(target.at, 12 - from.cell.span)) }] } : joined({ ...from.row, cells: others }, from.cell, target.at)
    return { design: withRow(design, from.part, paper, row), id }
  }
  if (!mayLand(design, paper, from.cell.thing.kind, target)) return stays
  const alone = from.row.cells.length === 1
  const fromIndex = shownRows(design, from.part, paper).findIndex((row) => row.id === from.row.id)
  const nextTo = !('rowId' in target) && alone && target.part === from.part
  if (nextTo && !('rowId' in target) && (target.index === fromIndex || target.index === fromIndex + 1)) return stays

  const { only, ...thing } = from.cell.thing
  const others = from.part !== 'after' && target.part === 'after' ? (only ?? PAPERS).filter((other) => other !== paper) : []
  const left =
    others.length > 0
      ? withRow(design, from.part, paper, { ...from.row, cells: from.row.cells.map((cell) => (cell.thing.id === id ? { ...cell, thing: { ...cell.thing, only: others } } : cell)) })
      : withPart(design, from.part, paper, without(partRows(design, from.part, paper), id))
  const landing = { ...thing, ...(target.part === 'after' ? {} : from.part === 'after' ? { only: [paper] } : only ? { only } : {}) } as Thing
  const own = ids(left, paper).has(id) ? freshId(left, paper, id.replace(/\d+$/, '').slice(0, 9) || 'thing') : id
  // The row it left may be gone: the place is counted among the rows that are left.
  const index = nextTo && others.length === 0 && !('rowId' in target) && target.index > fromIndex ? target.index - 1 : 'rowId' in target ? 0 : target.index
  return { design: landed(left, paper, { ...from.cell, thing: { ...landing, id: own } }, 'rowId' in target ? target : { part: target.part, index }), id: own }
}

/** One step with the keys or the panel's arrows; up and down also pass over the lines. */
export function nudgeThing(design: PaperDesign, paper: Paper, id: string, way: 'up' | 'down' | 'left' | 'right'): Acted {
  const stays: Acted = { design, id }
  const place = placeOf(design, paper, id)
  if (!place) return stays
  const { part, row, cell } = place
  if (way === 'left' || way === 'right') {
    const by = way === 'left' ? -1 : 1
    const sorted = byPlace(row.cells)
    const at = sorted.findIndex((other) => other.thing.id === id)
    const neighbour = sorted[at + by]
    const free = way === 'left' ? cell.at - (neighbour ? neighbour.at + neighbour.span : 0) : (neighbour ? neighbour.at : 12) - (cell.at + cell.span)
    const put = (places: Readonly<Record<string, number>>): Acted => ({ design: withRow(design, part, paper, { ...row, cells: row.cells.map((other) => ({ ...other, at: places[other.thing.id] ?? other.at })) }), id })
    if (free > 0) return put({ [id]: cell.at + by })
    if (!neighbour) return stays
    // Beside each other with no room between: they change places.
    const start = Math.min(cell.at, neighbour.at)
    return way === 'left' ? put({ [id]: start, [neighbour.thing.id]: start + cell.span }) : put({ [neighbour.thing.id]: start, [id]: start + neighbour.span })
  }
  const shown = shownRows(design, part, paper)
  const index = shown.findIndex((candidate) => candidate.id === row.id)
  // Out of a row with others: a row of its own above or under it; alone: past the next row.
  const to = row.cells.length > 1 ? (way === 'up' ? index : index + 1) : way === 'up' ? index - 1 : index + 2
  if (to >= 0 && to <= shown.length) return moveThing(design, paper, id, { part, index: to })
  if (way === 'up' && part === 'after') return moveThing(design, paper, id, { part: 'top', index: shownRows(design, 'top', paper).length })
  if (way === 'down' && part === 'top') return moveThing(design, paper, id, { part: 'after', index: 0 })
  return stays
}

/** Made wider or narrower, never under its smallest; what follows gives room, down to the smallest of each. */
export function spanThing(design: PaperDesign, paper: Paper, id: string, span: number): PaperDesign {
  const place = placeOf(design, paper, id)
  if (!place) return design
  const cells = byPlace(place.row.cells)
  const at = cells.findIndex((cell) => cell.thing.id === id)
  const before = cells.slice(0, at)
  const after = cells.slice(at + 1)
  const cell = cells[at]!
  // Alone or last with room on its left: it may also grow to the left, up to the full width.
  const room = 12 - leastOf(after)
  const free = before.length === 0 ? 0 : before.at(-1)!.at + before.at(-1)!.span
  const wanted = Math.max(smallestSpan(cell.thing.kind), Math.min(span, room - free))
  const start = Math.max(free, Math.min(cell.at, room - wanted))
  let from = start + wanted
  const rest: Cell[] = []
  after.forEach((other, index) => {
    const keep = leastOf(after.slice(index + 1))
    const otherAt = Math.max(other.at, from)
    const otherSpan = Math.max(leastSpan(other), Math.min(other.span, 12 - keep - otherAt))
    const place = Math.min(otherAt, 12 - keep - otherSpan)
    rest.push({ ...other, at: place, span: otherSpan })
    from = place + otherSpan
  })
  const next = { ...place.row, cells: [...before, { ...cell, at: start, span: wanted }, ...rest] }
  return withRow(design, place.part, paper, next)
}

/** Something of a thing changed: its words, its letters, its height, its side. */
export function changeThing<K extends ThingKind>(design: PaperDesign, paper: Paper, id: string, patch: Partial<Omit<ThingOf<K>, 'id' | 'kind'>>): PaperDesign {
  const place = placeOf(design, paper, id)
  if (!place) return design
  const thing = Object.fromEntries(Object.entries({ ...place.cell.thing, ...patch }).filter(([, value]) => value !== undefined)) as Thing
  const next = { ...place.row, cells: place.row.cells.map((cell) => (cell.thing.id === id ? { ...cell, thing } : cell)) }
  return withRow(design, place.part, paper, next)
}

export function takeOff(design: PaperDesign, paper: Paper, id: string): PaperDesign {
  const place = placeOf(design, paper, id)
  if (!place || !mayTakeOff(place, paper)) return design
  return withPart(design, place.part, paper, without(partRows(design, place.part, paper), id))
}

// ── something new ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a tool puts on the paper. Words and signatures stand on this paper; the rest, in the shared parts, on every one. */
function madeBy(design: PaperDesign, paper: Paper, tool: Tool, part: Part, fileId?: string): Thing {
  const only = part === 'after' ? {} : { only: [paper] }
  switch (tool) {
    case 'text':
      return { id: freshId(design, paper, 'text'), kind: 'text', words: { it: '', en: '' }, size: part === 'foot' ? 7 : 9, bold: false, italic: false, ink: 'TEXT', ...only }
    case 'line':
      return { id: freshId(design, paper, 'line'), kind: 'line', thick: true, mine: true }
    case 'picture':
      return fileId ? { id: freshId(design, paper, 'pic'), kind: 'picture', fileId, height: part === 'foot' ? 8 : 20 } : { id: freshId(design, paper, 'logo'), kind: 'logo', height: part === 'foot' ? 8 : 14 }
    case 'space':
      return { id: freshId(design, paper, 'space'), kind: 'space', height: 10 }
    case 'pay':
      return { id: freshId(design, paper, 'pay'), kind: 'pay', ...only }
    case 'signature':
      return { id: freshId(design, paper, 'sign'), kind: 'signature', words: { it: 'Firma', en: 'Signature' }, ...only }
  }
}

/** Why a tool cannot be used now (a message key); null: it can. */
export function toolHeld(design: PaperDesign, paper: Paper, tool: Tool): string | null {
  if (tool === 'pay' && PARTS.some((part) => shownRows(design, part, paper).some((row) => row.cells.some((cell) => cell.thing.kind === 'pay')))) return 'tool.payThere'
  if (PARTS.reduce((sum, part) => sum + shownRows(design, part, paper).reduce((cells, row) => cells + row.cells.length, 0), 0) >= DESIGN_LIMITS.things) return 'tool.full'
  return null
}

/** Where a pressed tool puts its thing: words above the sheet, the rest under it, before the room that fills the page. */
export function usualPlace(design: PaperDesign, paper: Paper, tool: Tool): Target {
  if (tool === 'text' || tool === 'line') return { part: 'top', index: shownRows(design, 'top', paper).length }
  if (tool === 'picture') return { part: 'top', index: 0 }
  const after = shownRows(design, 'after', paper)
  const fill = after.findIndex((row) => row.cells.some((cell) => cell.thing.kind === 'space' && cell.thing.height === 'FILL'))
  return { part: 'after', index: fill < 0 ? after.length : fill }
}

/** The thing a tool makes, on the paper; its id. Null: it may not stand there. */
export function addThing(design: PaperDesign, paper: Paper, tool: Tool, target: Target, fileId?: string): Acted | null {
  const thing = madeBy(design, paper, tool, target.part, fileId)
  if (toolHeld(design, paper, tool) || !mayLand(design, paper, thing.kind, target)) return null
  const span = 'rowId' in target ? 4 : thing.kind === 'text' || thing.kind === 'line' || thing.kind === 'space' ? 12 : thing.kind === 'signature' ? 4 : 6
  return { design: landed(design, paper, { at: 0, span, thing }, target), id: thing.id }
}

// ── the columns ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A width a column starts with, per mille. */
const FIRST_WIDTH: Readonly<Partial<Record<string, number>>> = { no: 50, code: 120, size: 70, uom: 70, discount: 90, colour: 110, ddt: 130, hs: 110, vat: 80, parcel: 90, delivery: 110 }

const withSheet = (design: PaperDesign, paper: Paper, lines: Partial<PaperDesign['papers'][Paper]['lines']>): PaperDesign => ({ ...design, papers: { ...design.papers, [paper]: { ...design.papers[paper], lines: { ...design.papers[paper].lines, ...lines } } } })
const withColumns = (design: PaperDesign, paper: Paper, columns: readonly DesignColumn[]): PaperDesign => withSheet(design, paper, { columns: fittedWidths(columns, mainColumnOf(paper), (key) => smallestWidth(paper, key)) })

export const offeredColumns = (paper: Paper): readonly LookColumnKey[] => OFFERED_COLUMNS[paper]

export function addColumn(design: PaperDesign, paper: Paper, key: LookColumnKey, label?: { it: string; en: string }): PaperDesign {
  const { columns } = sheetOf(design, paper)
  if (columns.some((column) => column.key === key) || columns.length >= DESIGN_LIMITS.columns) return design
  const column: DesignColumn = { key, width: FIRST_WIDTH[key] ?? 100, ...(label ? { label } : {}) }
  // At its usual place among the ones that stand; a column of one's own after what the line is.
  const order = OFFERED_COLUMNS[paper] as readonly string[]
  const before = columns.map((other, index) => ({ key: other.key, index })).filter((other) => (isOwnColumn(key) ? other.key === 'size' || other.key === mainColumnOf(paper) : order.includes(other.key) && order.indexOf(other.key) < order.indexOf(key)))
  const place = Math.max(-1, ...before.map((other) => other.index)) + 1
  return withColumns(design, paper, [...columns.slice(0, place), column, ...columns.slice(place)])
}

/** A column a person fills in, with a key no column has. */
export function ownColumnKey(design: PaperDesign, paper: Paper): LookColumnKey {
  const taken = new Set(sheetOf(design, paper).columns.map((column) => column.key))
  for (let count = 1; ; count += 1) if (!taken.has(`own:c${count}`)) return `own:c${count}`
}

export const mayTakeColumn = (paper: Paper, key: string): boolean => !lockedColumn(paper, key as LookColumnKey)
export const mayAddOwn = (design: PaperDesign, paper: Paper): boolean => takesOwnColumns(paper) && sheetOf(design, paper).columns.length < DESIGN_LIMITS.columns

export function takeColumn(design: PaperDesign, paper: Paper, key: string): PaperDesign {
  if (!mayTakeColumn(paper, key)) return design
  return withColumns(design, paper, sheetOf(design, paper).columns.filter((column) => column.key !== key))
}

/** A column pulled before the `index`-th one. */
export function moveColumn(design: PaperDesign, paper: Paper, key: string, index: number): PaperDesign {
  const { columns } = sheetOf(design, paper)
  const from = columns.findIndex((column) => column.key === key)
  if (from < 0 || index === from || index === from + 1 || index < 0 || index > columns.length) return design
  const rest = columns.filter((column) => column.key !== key)
  const place = index > from ? index - 1 : index
  return withSheet(design, paper, { columns: [...rest.slice(0, place), columns[from]!, ...rest.slice(place)] })
}

/** The edge between a column and the next one pulled by per mille of the sheet. */
export function pullEdge(design: PaperDesign, paper: Paper, key: string, by: number): PaperDesign {
  const { columns } = sheetOf(design, paper)
  const at = columns.findIndex((column) => column.key === key)
  const own = columns[at]
  const next = columns[at + 1]
  if (!own || !next) return design
  const moved = Math.round(Math.max(smallestWidth(paper, own.key) - own.width, Math.min(by, next.width - smallestWidth(paper, next.key))))
  return moved === 0 ? design : withSheet(design, paper, { columns: columns.map((column) => (column === own ? { ...column, width: own.width + moved } : column === next ? { ...column, width: next.width - moved } : column)) })
}

/** A column's width set; the main column gives or takes, for the main column itself the widest other one. */
export function widthColumn(design: PaperDesign, paper: Paper, key: string, width: number): PaperDesign {
  const { columns } = sheetOf(design, paper)
  const own = columns.find((column) => column.key === key)
  const main = mainColumnOf(paper)
  const giver = columns.filter((column) => column.key !== key).sort((a, b) => (b.key === main ? 1 : 0) - (a.key === main ? 1 : 0) || b.width - a.width)[0]
  if (!own || !giver) return design
  const next = Math.max(smallestWidth(paper, key), Math.min(width, DESIGN_LIMITS.columnWidth.max, own.width + giver.width - smallestWidth(paper, giver.key)))
  return next === own.width ? design : withSheet(design, paper, { columns: columns.map((column) => (column === own ? { ...column, width: next } : column === giver ? { ...column, width: giver.width + own.width - next } : column)) })
}

export function changeColumn(design: PaperDesign, paper: Paper, key: string, patch: Partial<Pick<DesignColumn, 'align' | 'label'>>): PaperDesign {
  return withSheet(design, paper, { columns: sheetOf(design, paper).columns.map((column) => (column.key === key ? (Object.fromEntries(Object.entries({ ...column, ...patch }).filter(([, value]) => value !== undefined)) as DesignColumn) : column)) })
}

export const changeSheet = (design: PaperDesign, paper: Paper, patch: Partial<Pick<PaperDesign['papers'][Paper]['lines'], 'stripes' | 'count' | 'sums'>>): PaperDesign => withSheet(design, paper, patch)

/** A, B, C … as over a sheet. */
export const columnLetter = (index: number): string => String.fromCharCode(65 + index)

// ── the whole paper ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A ready look from its beginning, in the colour picked. */
export const startAgain = (design: PaperDesign, ready: ReadyLook): PaperDesign => withWordsOf({ ...readyDesign(ready), colour: design.colour }, Object.fromEntries(PAPERS.map((paper) => [paper, design])))

// ── words with values ────────────────────────────────────────────────────────────────────────────────────────────────

/** The values words may name where this thing stands: on every paper it stands on. */
export const valuesFor = (thing: Pick<Thing, 'only'>, part: Part, paper: Paper): string[] => {
  const on = part === 'after' ? [paper] : (thing.only ?? PAPERS)
  return lookPlaceholders(on[0]!).filter((name) => on.every((other) => lookPlaceholders(other).includes(name)))
}

/** Whether words may stand on every paper: each value they name is known there. */
export const fitsEveryPaper = (words: { readonly it: string; readonly en: string }): boolean => {
  const every = valuesFor({}, 'top', 'INVOICE')
  return [...placeholdersIn(words.it), ...placeholdersIn(words.en)].every((name) => every.includes(name))
}

/** Words as a person edits them: `{{invoice.number}}` is written `[number of the invoice]`. */
export const shownWords = (words: string, name: (value: string) => string): string => words.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (_whole, value: string) => `[${name(value)}]`)
/** And back: a name in brackets that is a value becomes the value; anything else stays as typed (a brace of one's own is no value). */
export function typedWords(text: string, values: readonly string[], name: (value: string) => string): string {
  const known = new Map(values.map((value) => [name(value).toLowerCase(), value]))
  return text.replace(/\{\{|\}\}/g, '').replace(/\[([^[\]\n]+)\]/g, (whole, said: string) => (known.has(said.trim().toLowerCase()) ? `{{${known.get(said.trim().toLowerCase())!}}}` : whole))
}

/** Text put in at the caret, and where the caret goes. */
export function putIn(text: string, said: string, at: { readonly start: number; readonly end: number } | null): { readonly text: string; readonly caret: number } {
  const start = at ? Math.min(at.start, text.length) : text.length
  const end = at ? Math.min(Math.max(at.end, start), text.length) : text.length
  const before = text.slice(0, start)
  const gap = before !== '' && !/\s$/.test(before) ? ' ' : ''
  return { text: `${before}${gap}${said}${text.slice(end)}`, caret: start + gap.length + said.length }
}

// ── one step back, one forward ───────────────────────────────────────────────────────────────────────────────────────

export interface History {
  readonly past: readonly PaperDesign[]
  readonly now: PaperDesign
  readonly future: readonly PaperDesign[]
  /** What the last step was: the same again soon (typing, pulling) is one step. */
  readonly step: string | null
}
const KEPT = 100
export const historyOf = (design: PaperDesign): History => ({ past: [], now: design, future: [], step: null })
export function stepped(history: History, next: PaperDesign, step: string | null = null): History {
  if (next === history.now) return history
  if (step !== null && step === history.step) return { ...history, now: next, future: [] }
  return { past: [...history.past, history.now].slice(-KEPT), now: next, future: [], step }
}
export const undone = (history: History): History => (history.past.length === 0 ? history : { past: history.past.slice(0, -1), now: history.past.at(-1)!, future: [history.now, ...history.future], step: null })
export const redone = (history: History): History => (history.future.length === 0 ? history : { past: [...history.past, history.now], now: history.future[0]!, future: history.future.slice(1), step: null })
/** The run of one step ended (a pull was let go, a field was left): the next is another step. */
export const settled = (history: History): History => (history.step === null ? history : { ...history, step: null })

// ── what waits ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Why the design is not saved as it stands, as a message key by the first problem's path (factory-domain designProblems). */
export function problemWords(path: string): string {
  if (/\/label$/.test(path)) return 'wait.name'
  if (/\/words\//.test(path)) return 'wait.words'
  return 'wait.other'
}

/** What a look says of its own on these papers: the beginning of its first words (in this language, else the other), and whether it shows a picture. */
export function saysOf(design: PaperDesign, papers: readonly Paper[], language: DocumentLanguage): { readonly words: string | null; readonly pictures: boolean } {
  const things = papers.flatMap((paper) => PARTS.flatMap((part) => shownRows(design, part, paper))).flatMap((row) => row.cells.map((cell) => cell.thing))
  const words = things.flatMap((thing) => (thing.kind === 'text' ? [(thing.words[language].trim() || thing.words[otherLanguage(language)].trim()).replace(/\s+/g, ' ')] : [])).find((said) => said !== '')
  return { words: words ? (words.length > 90 ? `${words.slice(0, 89).trimEnd()}…` : words) : null, pictures: things.some((thing) => thing.kind === 'picture') }
}

/** Words that stand in one language only: the thing, a paper it is on, and the language that has none. */
export interface Unsaid {
  readonly id: string
  readonly paper: Paper
  readonly language: DocumentLanguage
}

/** The first words on these papers that stand in one language only (`languages`: the ones the papers will be in); null: all are said. */
export function unsaidOn(design: PaperDesign, papers: readonly Paper[], languages: readonly DocumentLanguage[] = ['it', 'en']): Unsaid | null {
  for (const paper of papers) {
    for (const { thing } of PARTS.flatMap((part) => shownRows(design, part, paper)).flatMap((row) => row.cells)) {
      if (thing.kind !== 'text' && thing.kind !== 'signature') continue
      const language = languages.find((name) => thing.words[name].trim() === '' && thing.words[otherLanguage(name)].trim() !== '')
      if (language) return { id: thing.id, paper, language }
    }
  }
  return null
}

/** Whether the words a person wrote on this paper speak of paying: the designer then says where the company's own account stands. It stops nobody. */
export const paysInWords = (design: PaperDesign, paper: Paper, language: DocumentLanguage, words: Readonly<Record<string, Readonly<Record<string, string>>>>): boolean =>
  speaksOfPaying([wordsOn(design, paper, language), ...(takesOwnColumns(paper) ? wordsOfColumns(words) : [])].join('\n'))

/** Why the server did not keep the design, by the path of what it names. */
export function refusedWords(path: string): string {
  if (/\/foot$/.test(path)) return 'kept.foot'
  if (/\/account$/.test(path)) return 'kept.account'
  if (/\/pictures$/.test(path)) return 'kept.picture'
  if (/\/pictures\/points$/.test(path)) return 'kept.pictures'
  return 'kept.refused'
}

export const otherLanguage = (language: DocumentLanguage): DocumentLanguage => (language === 'it' ? 'en' : 'it')
