/**
 * What a place is by where it stands. A place inside a hold place is a hold place too, and a place inside the finished goods is one of theirs;
 * a hold place inside the finished goods stays a hold place. One rule for the ledger, the lists, the plan and the shipments.
 */
export interface TreePlace {
  readonly id: string
  readonly kind: string
  readonly parentId: string | null
}

export interface PlaceArea {
  /** A QUARANTINE place, or inside one: what lies there without a lot is on hold. */
  readonly hold: boolean
  /** The finished goods, or inside them, and not on hold: shipments take their garments from here. */
  readonly finished: boolean
}

/** Deeper than any tree of places is; it also ends a circle. */
export const MAX_DEPTH = 32

export function areaOf(id: string, places: ReadonlyMap<string, TreePlace>): PlaceArea {
  let finished = false
  let place = places.get(id)
  for (let depth = 0; place && depth < MAX_DEPTH; depth++) {
    if (place.kind === 'QUARANTINE') return { hold: true, finished: false }
    if (place.kind === 'FINISHED_GOODS') finished = true
    place = place.parentId ? places.get(place.parentId) : undefined
  }
  return { hold: false, finished }
}
