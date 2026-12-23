/** Garments with a number of their own that can be released now, as both pages pick them. Pure. */

/** The most numbers one release names. */
export const NUMBERS_AT_ONCE = 500

export interface ReadyNumber {
  readonly id: string
  readonly serial: string
  /** The inspection looked at its garment. False: nobody wrote in which basket it lies now, so a person reads it on the garment. */
  readonly looked?: boolean | undefined
}

/** The most that go with one press. */
export const mostNumbers = (releasable: number): number => Math.min(releasable, NUMBERS_AT_ONCE)

/** The numbers picked when the page opens: of the garments somebody looked at, as many as may go. One that nobody is sure of is never picked by itself. */
export const numbersAtStart = (cell: { readonly releasable: number; readonly readySerials: readonly ReadyNumber[] }): string[] =>
  cell.readySerials
    .filter((entry) => entry.looked !== false)
    .slice(0, mostNumbers(cell.releasable))
    .map((entry) => entry.id)

/** What stays picked when the list is read again: a number that is gone (released by another person meanwhile) goes. */
export const stillReady = (picked: readonly string[], ready: readonly ReadyNumber[]): string[] => {
  const ids = new Set(picked)
  return ready.flatMap((entry) => (ids.has(entry.id) ? [entry.id] : []))
}
