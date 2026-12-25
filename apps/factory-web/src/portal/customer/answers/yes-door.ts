import type { Ask } from './model'

/** What a page knows of the questions that wait for this person, and how it reads them anew. */
export interface YesDoor {
  /** The questions this person may answer, as the page knows them now. */
  readonly known: readonly Ask[]
  /** Reads them anew; null: they cannot be read now. */
  readonly read: () => Promise<readonly Ask[] | null>
  /** This person may read what waits for an answer at all. */
  readonly mayRead: boolean
  /** A press is on its way: another one is the same press. */
  readonly reading: { current: boolean }
  /** The press works (again): what was said about one that did not goes away. */
  readonly worked?: () => void
  readonly open: (asks: readonly Ask[]) => void
}

/** A read that says nothing for so long cannot be read now: it is said, and the next press tries again. */
export const READ_WAITS_MS = 10_000

const inTime = (read: Promise<readonly Ask[] | null>): Promise<readonly Ask[] | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), READ_WAITS_MS)
  })
  return Promise.race([read.catch(() => null), late]).finally(() => clearTimeout(timer))
}

/**
 * The press for ONE question: the one window of every yes, with its seconds to take it back. A page can show the question before its list of what
 * waits is there (or before the list knows this new one). Who presses in that moment got an older window, without a way back: now the press reads
 * the list and opens the right one. `otherwise`: the older window, only for who may not answer; null: no window. `failed`: the list cannot be read
 * now: it is said, and no other window takes the yes.
 */
export function yesDoor(door: YesDoor, id: string | null | undefined, otherwise: (() => void) | null, failed: () => void): (() => void) | null {
  if (!id) return otherwise
  const known = door.known.find((ask) => ask.id === id)
  const open = (asks: readonly Ask[]) => {
    door.worked?.()
    door.open(asks)
  }
  if (known) return () => open([known])
  if (!door.mayRead || !otherwise) return otherwise
  return () => {
    if (door.reading.current) return
    door.reading.current = true
    void inTime(door.read()).then((asks) => {
      door.reading.current = false
      if (asks === null) return failed()
      const ask = asks.find((one) => one.id === id)
      if (ask) return open([ask])
      door.worked?.()
      otherwise()
    })
  }
}
