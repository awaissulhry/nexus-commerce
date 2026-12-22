/**
 * Fix round 21 Dec (FR-5, R3 F3; the same root as FLR-04) — the basket page's reads keep their order. Every read of the page (the first,
 * back online, after an Undo, a department pick, a live change, after a tap) wrote its answer when it landed, so an OLDER read that landed
 * after a newer one drew the older basket again (a problem card back at "Told" after Solved). Now each read takes a turn when it starts;
 * only the latest turn may write its answer. Pure: no React, no network.
 */
export interface ReadOrder {
  /**
   * A new read starts: its turn. `latest()` is asked once, when its answer is about to be written: true until another read started. A
   * `quiet` read (the page renews itself: ./renew.ts) may fail with nothing said, so it pushes no other read aside until it writes.
   */
  readonly begin: (quiet?: boolean) => { readonly latest: () => boolean }
}

export function readOrder(): ReadOrder {
  let last = 0
  /** The newest read that may push older ones aside: one that was asked for, or a quiet one that wrote. */
  let newest = 0
  return {
    begin: (quiet = false) => {
      const mine = ++last
      if (!quiet) newest = mine
      return {
        latest: () => {
          if (mine < newest) return false
          newest = mine
          return true
        },
      }
    },
  }
}
