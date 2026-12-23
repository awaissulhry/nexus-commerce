import { labelledReleased, labelsOfBasket, labelsOwed, releasedAsTheyLeft, standingOf, type LabelTally, type Leaving, type OfBasket, type Standing } from './owed'

/**
 * "A person looks at every printed label once, when it is sewn in" — how many garments of a batch are still to be looked at, and where they
 * are. It is counted as the labels themselves are (./owed standingOf): a look is on the garments of its basket and leaves with them. What
 * nobody looked at, less what has no label yet, is what somebody can look at now. Pure.
 */

/** Garments released, or taken back (less); `looked`: somebody looked at their labels with the check they were released from. */
export interface CheckedRelease extends OfBasket {
  readonly looked: boolean
}
/** One press "The labels are on and good"; `shipmentId`: it was said of the garments of that shipment. */
export interface LookedEntry extends OfBasket {
  readonly shipmentId: string | null
}
export interface LookFacts {
  readonly released: readonly CheckedRelease[]
  readonly entries: readonly LookedEntry[]
  /** Garments of which somebody said that there is nothing to look at (./owed leavesNothingToLookAt). */
  readonly settled: readonly OfBasket[]
  /** Labels printed again, or anew after the printer failed: another piece of paper than the one that was looked at. */
  readonly again: readonly OfBasket[]
  readonly leavings: readonly Leaving[]
}
/** A shipment as its garments are asked about: by the baskets its boxes name, and the rest. */
export interface ShipmentGarments {
  readonly id: string
  readonly gone: boolean
  readonly boxes: ReadonlyMap<string, number>
  readonly rest: number
}

/**
 * What the garments of a release lack themselves, beside those that are released already. Its own labels are on it: it lacks none, also where
 * garments that were released without a basket's name count one of them as theirs.
 */
export function lacksOf(tally: LabelTally, released: readonly OfBasket[], press: { readonly basketId: string | null; readonly garments: number }): { readonly lacks: number; readonly owed: number } {
  const owedOf = (events: readonly OfBasket[]) => labelsOwed(events.reduce((sum, event) => sum + event.quantity, 0), labelledReleased(tally, events))
  const owed = owedOf([...released, { at: Number.MAX_SAFE_INTEGER, quantity: press.garments, basketId: press.basketId }])
  const { basketId } = press
  const own = basketId !== null && labelsOfBasket(tally, basketId) >= press.garments + released.filter((event) => event.basketId === basketId).reduce((sum, event) => sum + event.quantity, 0)
  return { lacks: own ? 0 : Math.max(0, owed - owedOf(released)), owed }
}

/**
 * Whether the garments of a release had their labels when its check was signed: only then could the check look at them. A label that was printed
 * with that same press came after it. `said`: from elsewhere, as it stands today (what was taken back was never there).
 */
export function hadLabels(
  tally: LabelTally,
  said: readonly OfBasket[],
  released: readonly OfBasket[],
  check: { readonly signedAt: number; readonly releasedAt: number; readonly basketId: string | null; readonly garments: number },
): boolean {
  const then: LabelTally = {
    ...tally,
    log: [...tally.log.filter((event) => event.at < check.signedAt), ...said.filter((event) => event.at <= check.signedAt)],
    again: tally.again.filter((event) => event.at < check.signedAt),
    failed: tally.failed.filter((job) => job.at < check.signedAt),
  }
  return lacksOf(then, released.filter((event) => event.at < check.releasedAt), check).lacks === 0
}

type LogEvent = OfBasket & { readonly again: boolean }
/** The looks as a log of labels; without those said of `shipmentId`, which are counted for it alone. */
function logOf(facts: LookFacts, shipmentId: string | null): OfBasket[] {
  const leftAt = new Map<string, number>()
  for (const part of facts.leavings) leftAt.set(part.shipmentId, Math.min(leftAt.get(part.shipmentId) ?? Number.POSITIVE_INFINITY, part.at))
  const events: LogEvent[] = [
    ...facts.released.filter((event) => event.looked).map((event) => ({ ...event, again: false })),
    ...facts.settled.map((event) => ({ ...event, again: false })),
    ...facts.again.map((event) => ({ ...event, again: true })),
  ]
  /** The garments in the house at a moment, and those of them that nobody had looked at. */
  const houseAt = (at: number) => {
    const released = facts.released.filter((event) => event.at <= at)
    const leavings = facts.leavings.filter((part) => part.at < at)
    const log = withNewLabels(events.filter((event) => event.at <= at))
    return { garments: sumOf(released) - sumOf(leavings), open: standingOf({ tally: tallyOf(log), released: releasedAsTheyLeft(released, leavings), leavings }).here }
  }
  const leftOf = (entry: LookedEntry) => (entry.shipmentId === null ? null : (leftAt.get(entry.shipmentId) ?? null))
  // One of a box without a basket's name counts in the house from the moment that box leaves.
  const countsAt = (entry: LookedEntry) => (entry.shipmentId !== null && entry.basketId === null ? Math.max(entry.at, leftOf(entry) ?? 0) : entry.at)
  for (const entry of [...facts.entries].sort((a, b) => countsAt(a) - countsAt(b))) {
    const left = leftOf(entry)
    // What was said of a shipment after it had left is of no garment in the house; what was said of this one is counted for it alone.
    if (entry.shipmentId !== null && (entry.shipmentId === shipmentId || (left !== null && entry.at >= left))) continue
    if (entry.shipmentId === null || entry.basketId !== null) {
      events.push({ ...entry, again: false })
      continue
    }
    // Its boxes named no basket: some of its garments may be ones that were looked at before. Only the others are fewer in the house now.
    const then = houseAt(entry.at)
    const sure = Math.max(0, entry.quantity - Math.max(0, then.garments - then.open))
    const quantity = left === null ? sure : Math.min(sure, houseAt(left).open)
    if (quantity > 0) events.push(left === null ? { at: entry.at, quantity, basketId: `on ${entry.shipmentId}`, again: false } : { at: left, quantity, basketId: null, again: false })
  }
  return withNewLabels(events)
}
const sumOf = (events: readonly { readonly quantity: number }[]): number => events.reduce((sum, event) => sum + event.quantity, 0)
const tallyOf = (log: readonly OfBasket[]): LabelTally => ({ log, again: [], failed: [], then: 0, splits: [] })
/** A label that is printed again takes a look away, never more than there were. */
function withNewLabels(unsorted: readonly LogEvent[]): OfBasket[] {
  const events = [...unsorted].sort((a, b) => a.at - b.at || Number(a.again) - Number(b.again))
  const looked = new Map<string | null, number>()
  let all = 0
  return events.flatMap(({ at, quantity, basketId, again }) => {
    const count = again ? -Math.min(quantity, Math.max(0, basketId === null ? all : (looked.get(basketId) ?? 0))) : quantity
    looked.set(basketId, (looked.get(basketId) ?? 0) + count)
    all += count
    return count === 0 ? [] : [{ at, quantity: count, basketId }]
  })
}

const standOf = (facts: LookFacts, shipmentId: string | null, leaves: readonly OfBasket[]): Standing =>
  standingOf({
    tally: tallyOf(logOf(facts, shipmentId)),
    released: releasedAsTheyLeft(facts.released, [...facts.leavings, ...leaves]),
    leavings: facts.leavings,
  })

/** Of the garments in the house: how many nobody looked at, and of each basket. */
export function unlookedHere(facts: LookFacts): Pick<Standing, 'here' | 'lacks'> {
  return standOf(facts, null, [])
}

/**
 * Of the garments of one shipment, here or gone; `baskets`: on which ones a press is (basketsOfLook). `leaves`: what is packed and still here, this shipment last
 * (they may go before their release).
 */
export function unlookedOn(facts: LookFacts, shipment: ShipmentGarments, leaves: readonly OfBasket[]): { readonly count: number; readonly baskets: readonly { readonly basketId: string; readonly most: number }[] } {
  const stand = standOf(facts, shipment.id, leaves)
  const own = sumOf(
    withNewLabels([
      ...facts.entries.filter((entry) => entry.shipmentId === shipment.id).map((entry) => ({ ...entry, basketId: null, again: false })),
      ...facts.again.filter((event) => event.basketId === null || shipment.boxes.has(event.basketId)).map((event) => ({ ...event, basketId: null, again: true })),
    ]),
  )
  if (shipment.gone) return { count: Math.max(0, (stand.leftOn.get(shipment.id) ?? 0) - own), baskets: [...shipment.boxes].map(([basketId, most]) => ({ basketId, most })) }
  // A basket that was released by its own name lacks its looks for sure. The others came with a check of the whole order, and its looks name no
  // basket: they are on these garments only when no other basket of that check can be the one.
  const named = standOf(facts, shipment.id, [])
  const boxes = [...shipment.boxes].map(([basketId, garments]) => {
    const sure = Math.min(garments, named.lacks(basketId))
    return { basketId, sure, lot: Math.max(0, Math.min(garments, stand.lacks(basketId)) - sure) }
  })
  const lot = boxes.reduce((sum, box) => sum + box.lot, 0)
  const known = boxes.reduce((sum, box) => sum + box.sure, 0) + Math.max(0, lot - Math.max(0, stand.loose - Math.max(0, stand.lacking - named.lacking - lot)))
  const count = known + Math.max(0, Math.min(stand.here - known, shipment.rest))
  return { count: Math.max(0, count - own), baskets: [...boxes.map(({ basketId, sure }) => ({ basketId, most: sure })), ...boxes.map((box) => ({ basketId: box.basketId, most: box.lot }))] }
}

/** On which baskets the looks of one press are, the first ones first; what is left names none. */
export function basketsOfLook(count: number, baskets: readonly { readonly basketId: string; readonly most: number }[]): { readonly basketId: string | null; readonly quantity: number }[] {
  let left = count
  const given = new Map<string, number>()
  for (const { basketId, most } of baskets) {
    const quantity = Math.min(left, Math.max(0, most))
    left -= quantity
    if (quantity > 0) given.set(basketId, (given.get(basketId) ?? 0) + quantity)
  }
  return [...[...given].map(([basketId, quantity]) => ({ basketId, quantity })), ...(left > 0 ? [{ basketId: null, quantity: left }] : [])]
}
