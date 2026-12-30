import type { CellInput } from './model'

/**
 * A cell somebody types in, while a colleague (or the customer) writes the same cell: their value comes in under the open editor, and Enter would write over
 * words nobody here has seen. So the grid keeps what this person knows the cell to say, and asks before it writes: does it still say that?
 */
export interface OpenedCell {
  /** `row|column`. */
  readonly cell: string
  /** What this person knows it to say: as its editor opened; for a value that was refused or held back, as it said when that was typed or told. */
  readonly knows: readonly string[]
  /** This person's own value was on its way into it as it was opened: what comes in is theirs. */
  readonly mine: boolean
  /** A number is typed in it: 1280.5 and 1280.50 are one price there. In every other cell 1.1 and 1.10 are two codes. */
  readonly number?: boolean
  /** The value held back in it as it was opened: Enter writes it, Esc lets it go. */
  readonly held?: CellInput | undefined
}

/** Nothing of this person's is in it; it is on its way to the server; or it was refused or held back and waits in the cell. */
export type CellState = 'saved' | 'going' | 'waits'

export const cellKey = (row: string, column: string): string => `${row}|${column}`
/** The column of a cell. */
export const columnIn = (cell: string): string => cell.slice(cell.lastIndexOf('|') + 1)

/** A plain number as this app writes it. */
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

/** The same words; or, where a number is typed, the same number, however many places it is written with: a price is typed as 1280.5 and comes home as 1280.50. */
const same = (one: string, other: string, number: boolean): boolean => {
  const [a, b] = [one.trim(), other.trim()]
  return a === b || (number && NUMBER.test(a) && NUMBER.test(b) && Number(a) === Number(b))
}

/** Somebody else wrote in the cell since, and something else than what is typed now. */
export const writtenMeanwhile = (opened: OpenedCell | null, cell: string, savedNow: string, typed: string): boolean =>
  opened !== null && opened.cell === cell && !opened.mine && !same(savedNow, typed, opened.number === true) && !opened.knows.some((says) => same(says, savedNow, opened.number === true))

/** What is typed stays in its cell, unsaved, and the cell says what stands there now and how to keep one's own: Enter in the open cell, or typed again (a phone). */
export const heldBack = (typed: string, savedNow: string, keep: 'enter' | 'again'): CellInput => ({
  kind: 'unclear',
  text: typed,
  say: { key: `save.meanwhile.${savedNow.trim() === '' ? 'emptied' : 'written'}.${keep}`, params: { now: savedNow.trim() } },
})

/** What was typed and is not saved yet, by cell: what its person knew of the cell, and the values held back. */
export interface WaitingCells {
  /** The cell as its editor, or a phone's field, opens. */
  readonly opens: (cell: string, savedNow: string, state: CellState) => OpenedCell
  /** A typed value goes; the cell was known to say this: what is saved, and this person's own value that was in it and not saved yet. */
  readonly goes: (cell: string, knows: readonly string[]) => void
  /** A value is held back, and its person was told what stands there now. */
  readonly holds: (cell: string, value: CellInput, savedNow: string) => void
  readonly letGo: (cell: string) => void
  /** A value that was refused goes again with its row: did somebody else write in its cell since it was typed? */
  readonly again: (cell: string, savedNow: string, typed: string) => boolean
}

/** `number`: is a number typed in this cell? */
export function waitingCells(number: (cell: string) => boolean): WaitingCells {
  const known = new Map<string, readonly string[]>()
  const held = new Map<string, CellInput>()
  return {
    opens: (cell, savedNow, state) => ({ cell, knows: (state === 'waits' ? known.get(cell) : null) ?? [savedNow], mine: state === 'going', held: state === 'waits' ? held.get(cell) : undefined, number: number(cell) }),
    goes: (cell, knows) => {
      held.delete(cell)
      // While a value of one's own is in the cell the knowledge grows: of three quick values the first may be saved when the third has its turn.
      known.set(cell, knows.length > 1 ? [...(known.get(cell) ?? []), ...knows] : knows)
    },
    holds: (cell, value, savedNow) => {
      held.set(cell, value)
      known.set(cell, [savedNow])
    },
    letGo: (cell) => {
      held.delete(cell)
      known.delete(cell)
    },
    again: (cell, savedNow, typed) => writtenMeanwhile({ cell, knows: known.get(cell) ?? [savedNow], mine: false, number: number(cell) }, cell, savedNow, typed),
  }
}
