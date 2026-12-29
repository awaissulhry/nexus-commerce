/**
 * What a cell said when a person began to type in it. A sheet reads its rows again while somebody types (another person's change comes in place), and what
 * is typed then goes with the row's newest version: the server takes it, and the other person's value is gone; nobody saw it. So a sheet asks here before it
 * sends a typed cell. A change of another cell of the row stops nobody, nor does this person's own save of the same cell that arrives while they type again.
 */
export interface BegunCells {
  /** The cell's editor opened; `says`: what the cell says at that moment, read from its row. */
  began(cell: string, says: string): void
  /** The person knows that the cell says this, whatever the row on the screen says yet: their own save, or what they were just told. */
  knows(cell: string, says: string): void
  /**
   * What was typed goes now (`says`: what the cell says now). `seen`: what the person knows the cell to say; `changed`: it says something else, somebody else
   * wrote it since the typing began. A cell that no editor opened (a paste, a fill, Delete) is written at the press itself: it is never "changed meanwhile".
   */
  ended(cell: string, says: string): { readonly changed: boolean; readonly seen: readonly string[] }
  /** The editor closed: whatever is written in the cell later begins anew. */
  closed(cell: string): void
}

/** An own save comes back into its row within this time, on a slow line too. */
export const OWN_SAVE_MS = 30_000

export function begunCells(now: () => number = Date.now): BegunCells {
  const begun = new Map<string, string>()
  const known = new Map<string, { readonly says: string; readonly until: number }>()
  return {
    began: (cell, says) => {
      begun.set(cell, says)
      // The own save has arrived: what the cell says from now on, somebody else wrote.
      if (known.get(cell)?.says === says) known.delete(cell)
    },
    knows: (cell, says) => void known.set(cell, { says, until: now() + OWN_SAVE_MS }),
    ended: (cell, says) => {
      const own = known.get(cell)
      const seen = [begun.get(cell) ?? says, ...(own && own.until > now() ? [own.says] : [])]
      begun.delete(cell)
      return { changed: !seen.includes(says), seen }
    },
    closed: (cell) => void begun.delete(cell),
  }
}
