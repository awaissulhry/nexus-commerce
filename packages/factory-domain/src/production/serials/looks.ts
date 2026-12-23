import { bareInBoxes, labelledReleased, labelsOfBasket, labelsOwed, releasedAsTheyLeft, standingOf, type LabelEvent, type LabelTally, type Leaving, type OfBasket, type Standing } from './owed'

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
  readonly settled: readonly LabelEvent[]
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

type LogEvent = LabelEvent & { readonly again: boolean }
/** The looks as a log of labels; without those said of `shipmentId`, which are counted for it alone. */
function logOf(facts: LookFacts, shipmentId: string | null): LabelEvent[] {
  const leftAt = new Map<string, number>()
  for (const part of facts.leavings) leftAt.set(part.shipmentId, Math.min(leftAt.get(part.shipmentId) ?? Number.POSITIVE_INFINITY, part.at))
  const events: LogEvent[] = [
    ...facts.released.filter((event) => event.looked).map((event) => ({ ...event, again: false })),
    ...facts.settled.filter((event) => !shipmentId || event.shipmentId !== shipmentId).map((event) => ({ ...event, again: false })),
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
const tallyOf = (log: readonly LabelEvent[]): LabelTally => ({ log, again: [], failed: [], then: 0, splits: [] })
/** A label that is printed again takes a look away, never more than there were. */
function withNewLabels(unsorted: readonly LogEvent[]): LabelEvent[] {
  const events = [...unsorted].sort((a, b) => a.at - b.at || Number(a.again) - Number(b.again))
  const looked = new Map<string | null, number>()
  let all = 0
  return events.flatMap(({ at, quantity, basketId, shipmentId = null, again }) => {
    const count = again ? -Math.min(quantity, Math.max(0, basketId === null ? all : (looked.get(basketId) ?? 0))) : quantity
    looked.set(basketId, (looked.get(basketId) ?? 0) + count)
    all += count
    return count === 0 ? [] : [{ at, quantity: count, basketId, shipmentId }]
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

/** How many garments of a basket a press can be on. */
export interface OnBasket {
  readonly basketId: string
  readonly most: number
}
/**
 * Of the garments of one shipment, here or gone; `baskets`: on which ones a press is (basketsOfLook), less what was said of this shipment before.
 * `leaves`: what is packed and still here, this shipment last (they may go before their release).
 */
export function unlookedOn(facts: LookFacts, shipment: ShipmentGarments, leaves: readonly OfBasket[]): { readonly count: number; readonly baskets: readonly OnBasket[]; /** Of a whole basket, here: how many of its garments nobody looked at. */ readonly lacks: (basketId: string) => number } {
  const stand = standOf(facts, shipment.id, leaves)
  const said = [...facts.entries, ...facts.settled].filter((entry) => entry.shipmentId === shipment.id).map(({ at, quantity, basketId }) => ({ at, quantity, basketId, again: false }))
  const again = facts.again.filter((event) => event.basketId === null || shipment.boxes.has(event.basketId)).map(({ at, quantity, basketId }) => ({ at, quantity, basketId, again: true }))
  const own = sumOf(withNewLabels([...said, ...again].map((event) => ({ ...event, basketId: null }))))
  const ownOn = new Map<string | null, number>()
  for (const { basketId, quantity } of withNewLabels([...said, ...again])) ownOn.set(basketId, (ownOn.get(basketId) ?? 0) + quantity)
  const all = new Map(ownOn)
  const lacks = (basketId: string) => Math.max(0, stand.lacks(basketId) - Math.max(0, all.get(basketId) ?? 0))
  if (shipment.gone) {
    const open = stand.bareOn(shipment.id)
    return { lacks, count: Math.max(0, (stand.leftOn.get(shipment.id) ?? 0) - own), baskets: [...shipment.boxes.keys()].map((basketId) => ({ basketId, most: Math.max(0, (open.get(basketId) ?? 0) - (ownOn.get(basketId) ?? 0)) })) }
  }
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
  const open = (basketId: string, most: number) => {
    const before = Math.min(most, Math.max(0, ownOn.get(basketId) ?? 0))
    ownOn.set(basketId, (ownOn.get(basketId) ?? 0) - before)
    return { basketId, most: most - before }
  }
  return { lacks, count: Math.max(0, count - own), baskets: [...boxes.map((box) => open(box.basketId, box.sure)), ...boxes.map((box) => open(box.basketId, box.lot))] }
}

/**
 * What somebody can look at on one shipment: what nobody looked at, less its garments that have no label (`owed`, and basket by basket). Of a
 * basket that is only partly in its boxes never more than labels of it that nobody looked at. The bare ones of a basket come last in a press.
 */
export function toLookOn(facts: LookFacts, shipment: ShipmentGarments, leaves: readonly OfBasket[], label: Pick<Standing, 'lacks' | 'bareOn' | 'keptFor'> & { readonly owed: number }): { readonly count: number; readonly baskets: readonly OnBasket[] } {
  const { count, baskets, lacks } = unlookedOn(facts, shipment, leaves)
  const bare = bareInBoxes(label, shipment)
  const most = new Map([...shipment.boxes.keys()].map((basketId) => [basketId, shipment.gone ? Number.MAX_SAFE_INTEGER : Math.max(0, lacks(basketId) - label.lacks(basketId))]))
  const last: OnBasket[] = []
  let there = 0
  const first = baskets.map(({ basketId, most: open }) => {
    const off = Math.min(open, bare.get(basketId) ?? 0)
    bare.set(basketId, (bare.get(basketId) ?? 0) - off)
    if (off > 0) last.push({ basketId, most: off })
    there += open - off
    const can = Math.min(open - off, most.get(basketId) ?? 0)
    most.set(basketId, (most.get(basketId) ?? 0) - can)
    return { basketId, most: can }
  })
  const open = Math.max(0, count - label.owed)
  return { count: Math.min(open, sumOf(first.map((one) => ({ quantity: one.most }))) + Math.max(0, open - there)), baskets: [...first, ...last] }
}

/** On which baskets a press is (looks, labels, or a word about them), the first ones first; what is left names none. */
export function basketsOfLook(count: number, baskets: readonly OnBasket[]): { readonly basketId: string | null; readonly quantity: number }[] {
  let left = count
  const given = new Map<string, number>()
  for (const { basketId, most } of baskets) {
    const quantity = Math.min(left, Math.max(0, most))
    left -= quantity
    if (quantity > 0) given.set(basketId, (given.get(basketId) ?? 0) + quantity)
  }
  return [...[...given].map(([basketId, quantity]) => ({ basketId, quantity })), ...(left > 0 ? [{ basketId: null, quantity: left }] : [])]
}
