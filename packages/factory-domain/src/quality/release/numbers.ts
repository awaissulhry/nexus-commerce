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

const looked = (cell: { readonly readySerials: readonly ReadyNumber[] }): readonly ReadyNumber[] => cell.readySerials.filter((entry) => entry.looked !== false)

/**
 * The numbers picked when the page opens: those of the garments somebody looked at, when all of them may go (the first ones, where one release does not
 * hold them all). More of them than may go: one was scrapped after its number was printed, and nobody wrote which, so a person reads each on the garment.
 * One that nobody is sure of is never picked by itself.
 */
export const numbersAtStart = (cell: { readonly releasable: number; readonly readySerials: readonly ReadyNumber[] }): string[] =>
  looked(cell).length > cell.releasable
    ? []
    : looked(cell)
        .slice(0, NUMBERS_AT_ONCE)
        .map((entry) => entry.id)

/** Whether a person must read a number on the garment: nobody is sure of one of them, or there are more than may go. */
export const readOnGarment = (cell: { readonly releasable: number; readonly readySerials: readonly ReadyNumber[] }): boolean => cell.readySerials.length > cell.releasable || cell.readySerials.some((entry) => entry.looked === false)

/** What stays picked when the list is read again: a number that is gone (released by another person meanwhile) goes. */
export const stillReady = (picked: readonly string[], ready: readonly ReadyNumber[]): string[] => {
  const ids = new Set(picked)
  return ready.flatMap((entry) => (ids.has(entry.id) ? [entry.id] : []))
}
