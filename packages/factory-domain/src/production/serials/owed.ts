import { LABEL_REASONS } from '../../quality/release/basket'

/**
 * Labels still to print. A garment may be released before its label is on it (quality/release labelMayWait); from then on it is OWED one,
 * until its label is printed or somebody who may release says that it has one from elsewhere. One count for every page: the check of a
 * basket, the order, packing and the shipment. Pure.
 *
 *   labelled   the labels printed here, less those the printer did not print and nobody printed again, less the ones noted as missing,
 *              more the garments that carry a label from elsewhere, and what stood before labels were counted here (labelledThen); a label
 *              that was printed for a basket counts once that basket is released (onReleased), and goes with its garments into another
 *              basket (labelsOnBaskets)
 *   owed       what is released (less what was taken back) and has none
 */
export const LABEL_NOTE_KINDS = ['ELSEWHERE', 'MISSING', 'LOOKED'] as const
export type LabelNoteKind = (typeof LABEL_NOTE_KINDS)[number]

export interface At {
  readonly at: number
  readonly quantity: number
}
/** Labels or garments of ONE basket; null: of no basket that was said (the whole lot was released, or somebody said it of the size). */
export interface OfBasket extends At {
  readonly basketId: string | null
}
/** A print job that failed and stands so. */
export interface FailedPrint extends OfBasket {
  readonly id: string
  readonly shipmentId?: string | null
}
/** Garments that went from one basket into another: off into a basket of their own (a rework, a recut, a hold), or back when that one was voided. */
export interface BasketSplit {
  readonly at: number
  readonly from: string
  readonly to: string
  /** The garments that stay in `from`. */
  readonly stays: number
  /** How many of them have their label, as somebody saw it; null: nobody was asked. */
  readonly took?: number | null
}
/**
 * `said`: a word about garments (from elsewhere, or that word taken back), and no print. `shipmentId`: printed for, or said of, the garments of
 * that shipment. Where it had left by then, it lies in a warehouse of ours, and they are on its garments: not on those that stayed. Where it is
 * still packed, they leave with it, and not with another one before.
 */
export interface LabelEvent extends OfBasket {
  readonly said?: boolean
  readonly shipmentId?: string | null
}
export interface LabelTally {
  /** The labels since labels are counted here, one by one with their moment: a first print and one from elsewhere more, a missing one less. */
  readonly log: readonly LabelEvent[]
  /** Labels printed again, and anew for a job that failed: another piece of paper than the one that was there. */
  readonly renewed?: readonly OfBasket[]
  /** The prints again, each with its moment. */
  readonly again: readonly At[]
  /** The failed print jobs that nobody paid for yet (openFailures). */
  readonly failed: readonly FailedPrint[]
  /** Garments that count as labelled from the time before labels were counted here (labelledThen); 0 for a new work order. */
  readonly then: number
  /** The splits of its baskets. */
  readonly splits: readonly BasketSplit[]
}

const sumOf = (events: readonly At[]): number => events.reduce((sum, event) => sum + event.quantity, 0)

/**
 * A factory that has worked for years never starts with a mountain of old garments to label: labels are counted from ONE moment, and what was
 * released before it is never owed one. Of what was printed until then, only the REST counts for the garments released later: the labels
 * printed ahead, for garments that were finished and not released yet. The labels of the garments that were released pay for no new one, also
 * when one of those garments is taken back later.
 */
export const labelledThen = (then: { /** Released before the moment, less what of it was taken back at any time. */ readonly released: number; /** The same, as it stood at the moment. */ readonly releasedThen: number; readonly printed: number }): number =>
  then.released + Math.max(0, then.printed - then.releasedThen)

/**
 * The labels of failed prints that no later print again made up for, job by job. A new print that pays for them says so in the log (a MISSING
 * note that names the job); from then on the job counts no more, sent again or not: one failure is never paid twice.
 */
export function openFailures(tally: Pick<LabelTally, 'again' | 'failed'>): FailedPrint[] {
  const again = [...tally.again].sort((a, b) => a.at - b.at).map((entry) => ({ ...entry }))
  return [...tally.failed]
    .sort((a, b) => a.at - b.at)
    .flatMap((job) => {
      let left = job.quantity
      for (const entry of again) {
        if (left === 0) break
        if (entry.at <= job.at) continue
        const took = Math.min(left, entry.quantity)
        entry.quantity -= took
        left -= took
      }
      return left > 0 ? [{ ...job, quantity: left }] : []
    })
}

/** The garments of a cell that have their label, released or not. */
export const labelledOf = (tally: LabelTally): number => Math.max(0, tally.then + sumOf(tally.log) - sumOf(openFailures(tally)))

/**
 * The labels of a cell with their baskets, less the ones that did not print. Garments that go off into a basket of their own take the labels that
 * are on them along: as many as somebody saw on them (splitAsksLabels), else as many as cannot be on the ones that stay.
 */
export function labelsOnBaskets(tally: LabelTally): LabelEvent[] {
  const labels: LabelEvent[] = [...tally.log, ...openFailures(tally).map((job) => ({ at: job.at, quantity: -job.quantity, basketId: job.basketId, shipmentId: job.shipmentId ?? null }))]
  for (const split of [...tally.splits].sort((a, b) => a.at - b.at)) {
    const took = split.took ?? labels.filter((event) => event.basketId === split.from && event.at <= split.at).reduce((sum, event) => sum + event.quantity, 0) - split.stays
    if (took > 0) labels.push({ at: split.at, quantity: -took, basketId: split.from }, { at: split.at, quantity: took, basketId: split.to })
  }
  return labels
}
/**
 * Whether somebody has to say how many of the garments that go off have their label: only of a basket with some labels and not one for each. The
 * answer lies between what cannot be on the ones that stay and what there is. null: nobody is asked.
 */
export function splitAsksLabels(basket: { readonly live: number; readonly labels: number; readonly quantity: number }): { readonly least: number; readonly most: number } | null {
  const labels = Math.min(basket.live, Math.max(0, basket.labels))
  if (labels === 0 || labels === basket.live) return null
  return { least: Math.max(0, labels - (basket.live - basket.quantity)), most: Math.min(basket.quantity, labels) }
}
/** The labels that are on one basket now. */
export const labelsOfBasket = (tally: LabelTally, basketId: string): number => sumOf(labelsOnBaskets(tally).filter((event) => event.basketId === basketId))

/**
 * The labels that are on RELEASED garments, as they came: a label printed for a basket is on that basket, so it counts from the moment the
 * basket is released, and never for another one. Basket B with its ten labels, still waiting for its paper, does not hide that basket A went
 * without. Labels of no basket count for any garment. Garments that were released without saying of which basket (a lot) take the labels of
 * the baskets that wait, for nobody can say which ones they were; at most one for each of them.
 */
export function onReleased(tally: LabelTally, released: readonly OfBasket[]): At[] {
  const events = [...released.map((event) => ({ ...event, label: false })), ...labelsOnBaskets(tally).map((event) => ({ ...event, label: true }))].sort((a, b) => a.at - b.at)
  const garments = new Map<string | null, number>()
  const labels = new Map<string | null, number>()
  const of = (counts: ReadonlyMap<string | null, number>, basketId: string | null) => Math.max(0, counts.get(basketId) ?? 0)
  const now = (): number => {
    let own = 0
    let waiting = 0
    for (const basketId of labels.keys()) {
      if (basketId === null) continue
      const on = Math.min(of(garments, basketId), of(labels, basketId))
      own += on
      waiting += of(labels, basketId) - on
    }
    return own + (labels.get(null) ?? 0) + Math.min(of(garments, null), waiting)
  }
  const out: At[] = []
  let before = 0
  for (const event of events) {
    const counts = event.label ? labels : garments
    counts.set(event.basketId, (counts.get(event.basketId) ?? 0) + event.quantity)
    const after = now()
    if (after !== before) out.push({ at: event.at, quantity: after - before })
    before = after
  }
  return out
}

/** The released garments of a cell that have their label. */
export const labelledReleased = (tally: LabelTally, released: readonly OfBasket[]): number => Math.max(0, tally.then + sumOf(onReleased(tally, released)))

/**
 * Which baskets a print of `count` labels of one size is for, in this order: the basket of the press; those that leave now; the baskets that were released without
 * theirs; the finished ones that have none yet, the oldest first. What is left is of no basket (a lot, or one that is not known). A basket that
 * left without its labels gets none: they are for the ones that are here.
 */
export function basketsOfPrint(input: {
  readonly count: number
  /** The basket that is released with this print, and its garments. */
  readonly press: { readonly basketId: string; readonly garments: number } | null
  /** What leaves now: the garments that lack theirs, by basket (bareInBoxes), also where nobody released them yet. */
  readonly leaves?: ReadonlyMap<string, number>
  /** The baskets of the size, the oldest first. `labelled`: its labels, and its garments that left without one: they ask for none of this print. `gone`: garments of it that left. */
  readonly baskets: readonly { readonly basketId: string; readonly finished: number; readonly released: number; readonly labelled: number; readonly gone?: number }[]
}): { readonly basketId: string | null; readonly count: number }[] {
  const given = new Map<string, number>()
  let left = input.count
  const put = (basketId: string, lacks: number): void => {
    const count = Math.min(left, Math.max(0, lacks))
    if (count === 0) return
    given.set(basketId, (given.get(basketId) ?? 0) + count)
    left -= count
  }
  const give = (basketId: string, garments: number): void => put(basketId, garments - (input.baskets.find((basket) => basket.basketId === basketId)?.labelled ?? 0) - (given.get(basketId) ?? 0))
  const press = input.press
  if (press) give(press.basketId, (input.baskets.find((basket) => basket.basketId === press.basketId)?.released ?? 0) + press.garments)
  for (const [basketId, lacks] of input.leaves ?? []) put(basketId, lacks)
  const here = input.baskets.filter((basket) => Math.max(basket.released, basket.finished) > (basket.gone ?? 0))
  for (const basket of here) give(basket.basketId, basket.released)
  for (const basket of here) give(basket.basketId, basket.finished)
  return [...[...given].map(([basketId, count]) => ({ basketId, count })), ...(left > 0 ? [{ basketId: null, count: left }] : [])]
}

/** The garments of a cell that are released and have none. */
export const labelsOwed = (released: number, labelled: number): number => Math.max(0, released - labelled)

/** Garments that left the house on one shipment: of which basket, when a box of it names one. */
export interface Leaving extends OfBasket {
  readonly shipmentId: string
}

/**
 * Garments of a batch may leave before their release, with a reason. For the labels they count as released when they left: a garment that goes
 * out is asked for its label like every other one, and is not counted again when its release comes. `parts`: what left, in the order it did; the
 * shipment that is about to leave last.
 */
export function releasedAsTheyLeft(released: readonly OfBasket[], parts: readonly OfBasket[]): OfBasket[] {
  const events = [...released.map((event) => ({ ...event, part: false })), ...parts.map((event) => ({ ...event, part: true }))].sort((a, b) => a.at - b.at || Number(a.part) - Number(b.part))
  const out: OfBasket[] = []
  /** Garments released and not gone, and those that went ahead of their release: by basket, null when it is not known. */
  const here = new Map<string | null, number>()
  const ahead = new Map<string | null, number>()
  const add = (counts: Map<string | null, number>, basketId: string | null, quantity: number) => counts.set(basketId, (counts.get(basketId) ?? 0) + quantity)
  const all = () => [...here.values()].reduce((sum, quantity) => sum + quantity, 0)
  for (const { part, ...event } of events) {
    if (!part) {
      // Its garments may be gone already: of its own basket first, then of those nobody named.
      let left = event.quantity
      for (const basketId of new Set([event.basketId, null])) {
        const before = Math.min(Math.max(0, left), ahead.get(basketId) ?? 0)
        if (before === 0) continue
        add(ahead, basketId, -before)
        out.push({ at: event.at, quantity: -before, basketId })
        left -= before
      }
      out.push(event)
      add(here, event.basketId, left)
      continue
    }
    // A box names its basket, and the garments were released without it (a check of the whole order): now it is known of which one they are.
    const { basketId } = event
    const known = basketId === null ? 0 : Math.min(Math.max(0, event.quantity - Math.max(0, here.get(basketId) ?? 0)), Math.max(0, here.get(null) ?? 0))
    if (known > 0) {
      out.push({ at: event.at, quantity: -known, basketId: null }, { at: event.at, quantity: known, basketId })
      add(here, null, -known)
      add(here, basketId, known)
    }
    // Of no known basket: any released garment of the size may be the one.
    const has = basketId === null ? all() : Math.max(0, here.get(basketId) ?? 0)
    const early = Math.max(0, event.quantity - Math.max(0, has))
    if (early > 0) {
      out.push({ at: event.at, quantity: early, basketId: event.basketId })
      add(ahead, event.basketId, early)
    }
    add(here, event.basketId, early - event.quantity)
  }
  return out
}

/** How a cell stands: its labels, its garments and what left, basket by basket where that is known. */
export interface Standing {
  /** Garments without a label that are still in the house (it can go on), and those that left without and got none since. */
  readonly here: number
  readonly left: number
  /** Of the ones that left: by the shipment that took them. */
  readonly leftOn: ReadonlyMap<string, number>
  /** The same of one shipment, basket by basket (null: of no basket that a box names). */
  readonly bareOn: (shipmentId: string) => ReadonlyMap<string | null, number>
  /** Labels on a basket that are for a shipment which is still here. */
  readonly keptFor: (shipmentId: string, basketId: string) => number
  /** The baskets that are known here. */
  readonly baskets: readonly string[]
  /** Of one basket: its garments in the house that have no label of their own. */
  readonly lacks: (basketId: string) => number
  /** Labels in the house that belong to no basket and are on no garment that was released without one: good for any garment. */
  readonly loose: number
  /** All that the baskets in the house lack. */
  readonly lacking: number
}

/**
 * Where the garments without a label are. A label is on the garments of its basket, and leaves with them; of garments whose basket nobody
 * wrote down, those with a label are taken to leave first (nobody can say it of a batch), so it is never more than must have been. A label that
 * is printed later is on none of the garments that left, but for one that names their shipment (they lie in a warehouse of ours), and those of a
 * basket that has more labels now than garments in the house. `released`: the releases, and (less) what was taken back; `leavings`: what left.
 */
export function standingOf(cell: { readonly tally: LabelTally; readonly released: readonly OfBasket[]; readonly leavings: readonly Leaving[] }): Standing {
  const { tally, released, leavings } = cell
  const order = { released: 0, label: 1, missing: 2, on: 3, left: 4 } as const
  const events = [
    ...released.map((event) => ({ ...event, kind: 'released' as const, shipmentId: '' })),
    ...labelsOnBaskets(tally).map((event) => ({ ...event, kind: event.quantity < 0 ? ('missing' as const) : ('label' as const), shipmentId: event.shipmentId ?? '' })),
    ...onReleased(tally, released).map((event) => ({ ...event, basketId: null, kind: 'on' as const, shipmentId: '' })),
    ...leavings.map((event) => ({ ...event, kind: 'left' as const })),
  ].sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind])

  const baskets = new Map<string, { garments: number; labels: number; gone: number; goneLabelled: number }>()
  const of = (basketId: string) => baskets.get(basketId) ?? baskets.set(basketId, { garments: 0, labels: 0, gone: 0, goneLabelled: 0 }).get(basketId)!
  /** The labels on released garments of a basket that are still in the house. */
  const onHere = (basketId: string) => Math.max(0, Math.min(of(basketId).garments, of(basketId).labels) - of(basketId).goneLabelled)
  let labelled = tally.then
  let goneLabelled = 0
  /** Of no basket: the labels, the garments released without one, and what of both is gone. The labels are on those garments first. */
  const lot = { labels: tally.then, garments: 0, goneLabels: 0, gone: 0 }
  const looseNow = () =>
    Math.max(0, Math.min(lot.labels - lot.goneLabels - Math.max(0, lot.garments - lot.gone), labelled - goneLabelled - [...baskets.keys()].reduce((sum, basketId) => sum + onHere(basketId), 0)))
  /** The labels of a basket that can go with this shipment: not the ones for another shipment that is packed, as long as enough garments stay for those. */
  const labelsThatGo = (basketId: string, shipmentId: string, quantity: number): number => {
    const here = onHere(basketId)
    const others = [...(kept.get(basketId)?.keys() ?? [])].reduce((sum, other) => sum + (other === shipmentId || gone.has(other) ? 0 : keptFor(other, basketId)), 0)
    const stays = Math.max(0, of(basketId).garments - of(basketId).gone - quantity)
    return Math.max(0, here - others, here - stays)
  }
  const bare: { readonly shipmentId: string; readonly basketId: string | null; garments: number }[] = []
  /** Labels on a basket that are for one shipment, while it is packed: they leave with that one. */
  const kept = new Map<string, Map<string, number>>()
  const keptFor = (shipmentId: string, basketId: string) => Math.max(0, kept.get(basketId)?.get(shipmentId) ?? 0)
  const gone = new Set<string>()
  /** Labels that are on garments of a shipment that had left already: which, so that one that did not print comes off again. */
  const there: { readonly one: { garments: number }; readonly shipmentId: string; readonly basketId: string | null; quantity: number }[] = []
  const onGone = (event: { readonly quantity: number; readonly basketId: string | null; readonly shipmentId: string }): number => {
    if (event.shipmentId === '') return 0
    let left = Math.abs(event.quantity)
    if (event.quantity < 0) {
      for (const label of there.filter((one) => one.shipmentId === event.shipmentId && one.basketId === event.basketId)) {
        const off = Math.min(left, label.quantity)
        label.quantity -= off
        label.one.garments += off
        left -= off
      }
      return event.quantity + left
    }
    const own = bare.filter((one) => one.shipmentId === event.shipmentId)
    for (const one of [...own.filter(({ basketId }) => basketId === event.basketId), ...own.filter(({ basketId }) => basketId !== event.basketId && (basketId === null || event.basketId === null))]) {
      const quantity = Math.min(left, one.garments)
      if (quantity === 0) continue
      one.garments -= quantity
      left -= quantity
      there.push({ one, shipmentId: event.shipmentId, basketId: event.basketId, quantity })
    }
    return event.quantity - left
  }
  for (const event of events) {
    if (event.kind === 'on') labelled += event.quantity
    else if (event.kind === 'label' || event.kind === 'missing') {
      const away = onGone(event)
      goneLabelled += away
      if (event.basketId === null) {
        lot.labels += event.quantity
        lot.goneLabels += away
      } else {
        of(event.basketId).labels += event.quantity
        of(event.basketId).goneLabelled += away
        if (event.shipmentId !== '' && !gone.has(event.shipmentId)) {
          const shares = kept.get(event.basketId) ?? kept.set(event.basketId, new Map()).get(event.basketId)!
          shares.set(event.shipmentId, (shares.get(event.shipmentId) ?? 0) + event.quantity)
        }
      }
    } else if (event.kind === 'released') {
      if (event.basketId === null) lot.garments += event.quantity
      else of(event.basketId).garments += event.quantity
    } else {
      gone.add(event.shipmentId)
      const own = event.basketId === null ? 0 : Math.min(event.quantity, labelsThatGo(event.basketId, event.shipmentId, event.quantity))
      const most = event.basketId === null ? Math.max(0, labelled - goneLabelled) : own + looseNow()
      const took = Math.min(event.quantity, most)
      if (event.basketId !== null) {
        of(event.basketId).gone += event.quantity
        of(event.basketId).goneLabelled += own
        lot.goneLabels += took - own
      } else {
        lot.gone += event.quantity
        lot.goneLabels += Math.min(took, Math.max(0, lot.labels - lot.goneLabels))
      }
      goneLabelled += took
      if (event.quantity > took) bare.push({ shipmentId: event.shipmentId, basketId: event.basketId, garments: event.quantity - took })
    }
  }

  const net = sumOf(released)
  const owed = labelsOwed(net, Math.max(0, labelled))
  // What must be in the house of the garments without one; the rest is among those that left bare, less the ones that got one since.
  const bareNow = sumOf(bare.map(({ garments }) => ({ at: 0, quantity: garments })))
  const left = Math.min(bareNow, owed)
  let paid = bareNow - left
  const spare = (basketId: string) => Math.max(0, onHere(basketId) - Math.max(0, of(basketId).garments - of(basketId).gone))
  for (const known of [true, false])
    for (const one of bare) {
      const got = Math.min(paid, one.garments, known ? (one.basketId === null ? 0 : spare(one.basketId)) : one.garments)
      one.garments -= got
      paid -= got
    }
  const lacks = (basketId: string) => Math.max(0, of(basketId).garments - of(basketId).gone - onHere(basketId))
  const leftOn = new Map<string, number>()
  for (const one of bare) if (one.garments > 0) leftOn.set(one.shipmentId, (leftOn.get(one.shipmentId) ?? 0) + one.garments)
  return {
    here: Math.min(owed - left, Math.max(0, net - sumOf(leavings))),
    left,
    leftOn,
    bareOn: (shipmentId) => {
      const out = new Map<string | null, number>()
      for (const one of bare) if (one.shipmentId === shipmentId && one.garments > 0) out.set(one.basketId, (out.get(one.basketId) ?? 0) + one.garments)
      return out
    },
    keptFor: (shipmentId, basketId) => (gone.has(shipmentId) ? 0 : keptFor(shipmentId, basketId)),
    baskets: [...baskets.keys()],
    lacks,
    loose: looseNow(),
    lacking: [...baskets.keys()].reduce((sum, basketId) => sum + lacks(basketId), 0),
  }
}

/**
 * The garments of ONE shipment that have no label, asked where goods leave. One that has left: its own bare ones. One that is here: a basket in
 * its boxes answers for itself, so a packer with labelled garments in the hand is not asked because of others of that size; the garments of no
 * known basket are asked by size. `boxes`: its garments by basket; `rest`: those no box names.
 */
export function owedOnShipment(standing: Standing, shipment: OnBoxes & { readonly rest: number }): number {
  if (shipment.gone) return standing.leftOn.get(shipment.id) ?? 0
  const lacks = [...bareInBoxes(standing, shipment).values()].reduce((sum, garments) => sum + garments, 0)
  // A label of no basket is good for them too.
  const known = Math.min(Math.max(0, lacks - standing.loose), standing.here)
  return known + owedAmong(standing.here - known, shipment.rest)
}

export interface OnBoxes {
  readonly id: string
  readonly gone: boolean
  readonly boxes: ReadonlyMap<string, number>
}
/** The garments in the boxes of one shipment that have no label, by the baskets that the boxes name. */
export function bareInBoxes(standing: Pick<Standing, 'lacks' | 'bareOn' | 'keptFor'>, shipment: OnBoxes): Map<string, number> {
  if (shipment.gone) return new Map([...standing.bareOn(shipment.id)].flatMap(([basketId, garments]) => (basketId === null ? [] : [[basketId, garments] as const])))
  return new Map([...shipment.boxes].map(([basketId, garments]) => [basketId, Math.max(0, Math.min(garments - standing.keptFor(shipment.id, basketId), standing.lacks(basketId)))]))
}

/** Of `garments` of a cell (one basket's, one shipment's): as many as may be without a label. The labels name no garment, so it is asked of all. */
export const owedAmong = (owed: number, garments: number): number => Math.max(0, Math.min(owed, garments))

/**
 * Garments of a release were taken back: which notes "from elsewhere" go with them, and how much of each. First what the release said itself;
 * then what was said later of garments of that size, the newest first, as nobody can tell which garment it was said of. A garment that stays may
 * be asked for once more; one without a label is never hidden behind the note of another one. What an OTHER release said stays. `notes`: the
 * ones that are the last to go come first.
 */
export function notesTakenBack(notes: readonly { readonly id: string; readonly quantity: number; /** This release's own word, another release's, or said on a card. */ readonly by: 'THIS' | 'OTHER' | 'CARD' }[], takenBack: number): { readonly id: string; readonly quantity: number }[] {
  let left = takenBack
  return [...notes.filter((note) => note.by === 'THIS'), ...notes.filter((note) => note.by === 'CARD').reverse()].flatMap((note) => {
    const took = Math.min(left, note.quantity)
    left -= took
    return took > 0 ? [{ id: note.id, quantity: took }] : []
  })
}

/** The reason that says the label is on the garment already: those garments need none. Every other reason leaves it owed. */
export const saysItIsOnIt = (reason: string | null | undefined): boolean => LABEL_REASONS.find(({ code }) => code === 'ON_IT')!.words.en === reason?.trim()

/** The check asks nothing of a label that is not there (quality/release labelStillToPrint), unless somebody says that it is on the garment already. */
export const asksNoLabelPoints = (toCome: boolean | undefined, reason: string | null | undefined): boolean => toCome === true && !saysItIsOnIt(reason)

/** The words one tap gives for "it has one from elsewhere" (or a person's own). The record keeps the English ones; a screen shows its reader's. */
export const ELSEWHERE_REASONS: readonly { readonly code: string; readonly words: { readonly en: string; readonly it: string; readonly ur: string } }[] = Object.freeze([
  { code: 'SEWN_IN', words: { en: 'It was sewn in before.', it: 'È stata cucita prima.', ur: 'یہ پہلے ہی سی دیا گیا تھا۔' } },
  { code: 'CUSTOMER', words: { en: 'The customer puts its own on.', it: 'Il cliente mette la sua.', ur: 'گاہک اپنا لیبل خود لگاتا ہے۔' } },
])
/**
 * A word about a label from elsewhere that leaves nothing to look at: "it was sewn in before" (who says it has the label before them), and "the
 * customer puts its own on" (nothing of ours is there). Any other word is of a label that somebody still sews in here, and it is looked at then.
 */
export const leavesNothingToLookAt = (reason: string): boolean => ELSEWHERE_REASONS.some(({ words }) => words.en === reason.trim())

/** "Not good": why a label is printed again, with one tap (or a person's own words). */
export const NOT_GOOD_REASONS: readonly { readonly code: string; readonly words: { readonly en: string; readonly it: string; readonly ur: string } }[] = Object.freeze([
  { code: 'UNREADABLE', words: { en: 'It cannot be read.', it: 'Non si legge.', ur: 'یہ پڑھا نہیں جاتا۔' } },
  { code: 'DAMAGED', words: { en: 'It is damaged.', it: 'È rovinata.', ur: 'یہ خراب ہو گیا ہے۔' } },
  { code: 'LOST', words: { en: 'It is lost.', it: 'Si è persa.', ur: 'یہ گم ہو گیا ہے۔' } },
])

/** A reason in the reader's language: one of the fixed ones (of the release, or of this list), else as it was written. */
export function elsewhereWords(reason: string, language: string | null | undefined): string {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  return [...ELSEWHERE_REASONS, ...NOT_GOOD_REASONS, ...LABEL_REASONS].find(({ words }) => words.en === reason)?.words[lang] ?? reason
}
