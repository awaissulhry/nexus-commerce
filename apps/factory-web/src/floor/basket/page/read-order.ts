/**
 * Fix round 21 Dec (FR-5, R3 F3; the same root as FLR-04) — the basket page's reads keep their order. Every read of the page (the first,
 * back online, after an Undo, a department pick, a live change, after a tap) wrote its answer when it landed, so an OLDER read that landed
 * after a newer one drew the older basket again (a problem card back at "Told" after Solved). Now each read takes a turn when it starts;
 * only the latest turn may write its answer. Pure: no React, no network.
 */
export interface ReadOrder {
  /** A new read starts: its turn. `latest()` stays true until another read starts. */
  readonly begin: () => { readonly latest: () => boolean }
}

export function readOrder(): ReadOrder {
  let last = 0
  return {
    begin: () => {
      const mine = ++last
      return { latest: () => mine === last }
    },
  }
}
