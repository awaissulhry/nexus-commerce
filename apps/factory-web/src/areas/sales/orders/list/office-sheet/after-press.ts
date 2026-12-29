import { undoLost } from '../../../../../lib/undo/model'
import type { SheetRowRead } from './api'
import { orderKeyOf } from './map'

/** What the orders list does after a press of this person: their own change is no news to them, and "Restrict on the floor" has its way back. */

/** A change comes back from the server within a moment; after this it is somebody else's. */
export const OWN_MS = 8_000

export interface OwnWrites {
  add(id: string): void
  /** A live change of a record this person changed a moment ago (its fields name the record). */
  has(change: { readonly fields?: Readonly<Record<string, unknown>> }): boolean
  ids(): ReadonlySet<string>
}

export function ownWrites(now: () => number = Date.now): OwnWrites {
  const until = new Map<string, number>()
  const ids = (): ReadonlySet<string> => {
    for (const [id, end] of until) if (end <= now()) until.delete(id)
    return new Set(until.keys())
  }
  return {
    add: (id) => void until.set(id, now() + OWN_MS),
    has: (change) => {
      const mine = ids()
      return Object.values(change.fields ?? {}).some((value) => typeof value === 'string' && mine.has(value))
    },
    ids,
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

/** An order that a press restricted, with the version it got. */
export interface Restricted {
  readonly row: Pick<SheetRowRead, 'kind' | 'id'>
  readonly version: number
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
