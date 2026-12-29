import type { SheetCommit } from '../../../../../lib/orders-sheet/model'
import { undoLost } from '../../../../../lib/undo/model'
import type { SheetRowRead } from './api'
import { orderKeyOf } from './map'

/** What the orders list does after a press of this person: their own change is no news to them, and "Restrict on the floor" has its way back. */

/** A change comes back from the server within a moment; after this it is somebody else's. */
export const OWN_MS = 8_000

export interface OwnWrites {
  add(id: string): void
  /** The records of a live change that this person changed a moment ago (its fields name them); none: it is somebody else's. */
  of(change: { readonly fields?: Readonly<Record<string, unknown>> }): readonly string[]
}

export function ownWrites(now: () => number = Date.now): OwnWrites {
  const until = new Map<string, number>()
  return {
    add: (id) => void until.set(id, now() + OWN_MS),
    of: (change) => {
      for (const [id, end] of until) if (end <= now()) until.delete(id)
      return Object.values(change.fields ?? {}).filter((value): value is string => typeof value === 'string' && until.has(value))
    },
  }
}

/** What this person's own saves left behind, until the page holds it: the next save of the same order starts from it (its version, its other new values). */
export interface OwnRows {
  /** The rows as they are now: a row that an own save made newer than the read stands in its place. */
  over(rows: readonly SheetRowRead[]): readonly SheetRowRead[]
  /** `says`: what the saved cell says in the saved row. */
  put(row: SheetRowRead, commit: SheetCommit, says: string | null): void
  /** The cell says what this person's own last save there made it say. */
  wrote(commit: SheetCommit, says: string): boolean
}

const cellKeyOf = (commit: SheetCommit): string => `${commit.lineKey ?? commit.orderKey}|${commit.column}`

export function ownRows(): OwnRows {
  const made = new Map<string, SheetRowRead>()
  const words = new Map<string, string | null>()
  return {
    over: (rows) =>
      rows.map((row) => {
        const own = made.get(orderKeyOf(row))
        return own && own.version > row.version ? own : row
      }),
    put: (row, commit, says) => {
      made.set(orderKeyOf(row), row)
      words.set(cellKeyOf(commit), says)
    },
    wrote: (commit, says) => words.get(cellKeyOf(commit)) === says,
  }
}

/** Only these records from a new read, each where it stands (the rows never move under the person); one the read no longer has stays as it is. */
export function withRowsOf(rows: readonly SheetRowRead[], read: readonly SheetRowRead[], ids: ReadonlySet<string>): SheetRowRead[] {
  const fresh = new Map(read.filter((row) => ids.has(row.id)).map((row) => [orderKeyOf(row), row]))
  return rows.map((row) => {
    const now = fresh.get(orderKeyOf(row))
    return now && now.version >= row.version ? now : row
  })
}

/** Of the orders that were asked for, those that stand on the page and that the read did not bring (they left this tab, or stand far down): they wait behind "Show". */
export const notRead = (rows: readonly SheetRowRead[], read: readonly SheetRowRead[], ids: ReadonlySet<string>): number => {
  const came = new Set(read.map((row) => row.id))
  return rows.filter((row) => ids.has(row.id) && !came.has(row.id)).length
}

/**
 * An order that this press restricted, with the version it got. The server answers "restricted" too when a colleague had done it before and this page did
 * not know yet (`changed: false`): such an order is not in this list, since it is not this person's to open again.
 */
export interface Restricted {
  readonly row: Pick<SheetRowRead, 'kind' | 'id'>
  readonly version: number
}

/** What a press did to the rows that it could restrict: which it changed, how many a colleague had restricted before, how many were refused and why. */
export interface RestrictRun {
  readonly done: readonly Restricted[]
  readonly already: number
  readonly refused: number
  readonly error: unknown
}

/** One after the other, so that a no to one leaves the others as they are. */
export async function restrictAll<Row extends Pick<SheetRowRead, 'kind' | 'id' | 'version'>>(rows: readonly Row[], restrict: (row: Row) => Promise<{ readonly version: number; readonly changed: boolean }>): Promise<RestrictRun> {
  const done: Restricted[] = []
  let already = 0
  let refused = 0
  let error: unknown = null
  for (const row of rows) {
    try {
      const { version, changed } = await restrict(row)
      if (changed) done.push({ row, version })
      else already++ // a colleague had done it: it is not ours to open again
    } catch (no) {
      refused++
      error = no
    }
  }
  return { done, already, refused, error }
}

/** Opens each again. `lost`: an answer did not come, so the same press may be tried again; a no of the server leaves that order as it is. */
export async function openAgain(done: readonly Restricted[], open: (one: Restricted, n: number) => Promise<unknown>): Promise<{ readonly opened: number; readonly lost: boolean }> {
  let opened = 0
  for (const [n, one] of done.entries()) {
    try {
      await open(one, n)
      opened++
    } catch (error) {
      if (undoLost(error)) return { opened, lost: true }
    }
  }
  return { opened, lost: false }
}
