/**
 * Child rows of a fulfilment table (look/TABLE-RULES.md, rules 2–9) — PURE, tested in Node.
 *
 * A table stays a flat list. An open row's children stand right under it as real rows, in the same columns. While they are
 * read, when the read failed, or when there are none, ONE note row stands there instead. The hook (`useChildRows.tsx`)
 * keeps what is open and hands the list to `NexusGrid`, `DataGrid` or `GridCardList`.
 */

export type ChildNoteKind = 'reading' | 'failed' | 'none'

/** The grey row under an open row that has no lines to show (yet). */
export interface ChildNote {
  readonly __childNote: true
  readonly id: string
  readonly parentId: string
  readonly kind: ChildNoteKind
  /** `failed`: why, in plain words. */
  readonly reason: string | null
}

export const isChildNote = (data: unknown): data is ChildNote =>
  typeof data === 'object' && data !== null && '__childNote' in data

/** A child's row id when the same record can also stand at the top of the list (a movement under another movement). */
export const childRowId = (parentId: string, id: string): string => `${parentId}~${id}`

export interface ChildRowsInput<T> {
  rows: readonly T[]
  rowId: (row: T) => string
  /** Row ids that are open. */
  open: ReadonlySet<string>
  /** The row gets a chevron. False = the empty slot. */
  hasChildren: (row: T) => boolean
  /** The row's children; null or undefined = not read yet. */
  childrenOf: (row: T) => readonly T[] | null | undefined
  /** Why the children could not be read; null = no failure. Children that are there win over a failed re-read. */
  failed?: (row: T) => string | null | undefined
}

export interface ChildRows<T> {
  /** The whole list, notes included: for the grid. */
  list: Array<T | ChildNote>
  /** The list without the notes: for ticks, export, "next product". */
  data: T[]
  /** Child row id → its parent's row id. */
  parentOf: Map<string, string>
}

export function childRows<T>({ rows, rowId, open, hasChildren, childrenOf, failed }: ChildRowsInput<T>): ChildRows<T> {
  const list: Array<T | ChildNote> = []
  const data: T[] = []
  const parentOf = new Map<string, string>()
  for (const row of rows) {
    const id = rowId(row)
    list.push(row)
    data.push(row)
    if (!open.has(id) || !hasChildren(row)) continue
    const children = childrenOf(row)
    if (children?.length) {
      for (const child of children) {
        list.push(child)
        data.push(child)
        parentOf.set(rowId(child), id)
      }
      continue
    }
    const reason = children ? null : failed?.(row) ?? null
    const kind: ChildNoteKind = children ? 'none' : reason != null ? 'failed' : 'reading'
    list.push({ __childNote: true, id: `${id}~note`, parentId: id, kind, reason })
  }
  return { list, data, parentOf }
}
