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
}
/** Garments that went from one basket into another: off into a basket of their own (a rework, a recut, a hold), or back when that one was voided. */
export interface BasketSplit {
  readonly at: number
  readonly from: string
  readonly to: string
  /** The garments that stay in `from`. */
  readonly stays: number
}
export interface LabelTally {
  /** The labels since labels are counted here, one by one with their moment: a first print and one from elsewhere more, a missing one less. */
  readonly log: readonly OfBasket[]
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
 * are on them along: as many as cannot be on the ones that stay (nobody wrote down which garment had its label already).
 */
export function labelsOnBaskets(tally: LabelTally): OfBasket[] {
  const labels: OfBasket[] = [...tally.log, ...openFailures(tally).map((job) => ({ at: job.at, quantity: -job.quantity, basketId: job.basketId }))]
  for (const split of [...tally.splits].sort((a, b) => a.at - b.at)) {
    const took = labels.filter((event) => event.basketId === split.from && event.at <= split.at).reduce((sum, event) => sum + event.quantity, 0) - split.stays
    if (took > 0) labels.push({ at: split.at, quantity: -took, basketId: split.from }, { at: split.at, quantity: took, basketId: split.to })
  }
  return labels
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
 * Which baskets a print of `count` labels of one size is for, in this order: the basket of the press; the baskets that were released without
 * theirs; the finished ones that have none yet, the oldest first. What is left is of no basket (a lot, or one that is not known).
 */
export function basketsOfPrint(input: {
  readonly count: number
  /** The basket that is released with this print, and its garments. */
  readonly press: { readonly basketId: string; readonly garments: number } | null
  /** The baskets of the size, the oldest first. */
  readonly baskets: readonly { readonly basketId: string; readonly finished: number; readonly released: number; readonly labelled: number }[]
}): { readonly basketId: string | null; readonly count: number }[] {
  const given = new Map<string, number>()
  let left = input.count
  const give = (basketId: string, garments: number): void => {
    const has = (input.baskets.find((basket) => basket.basketId === basketId)?.labelled ?? 0) + (given.get(basketId) ?? 0)
    const count = Math.min(left, Math.max(0, garments - has))
    if (count === 0) return
    given.set(basketId, (given.get(basketId) ?? 0) + count)
    left -= count
  }
  const press = input.press
  if (press) give(press.basketId, (input.baskets.find((basket) => basket.basketId === press.basketId)?.released ?? 0) + press.garments)
  for (const basket of input.baskets) give(basket.basketId, basket.released)
  for (const basket of input.baskets) give(basket.basketId, basket.finished)
  return [...[...given].map(([basketId, count]) => ({ basketId, count })), ...(left > 0 ? [{ basketId: null, count: left }] : [])]
}

/** The garments of a cell that are released and have none. */
export const labelsOwed = (released: number, labelled: number): number => Math.max(0, released - labelled)

/**
 * The garments that left without a label, each time as it stood when they left: a label that is printed later is on none of them. Those with a
 * label are taken to leave first (nobody can say it of a batch), so it is never more than must have been.
 */
export function leftBare(cell: { readonly tally: LabelTally; /** The releases, and (less) what was taken back. */ readonly released: readonly OfBasket[]; readonly left: readonly At[] }): number {
  const order = { released: 0, labelled: 1, left: 2 } as const
  const events = [
    ...cell.released.map((event) => ({ ...event, kind: 'released' as const })),
    ...onReleased(cell.tally, cell.released).map((event) => ({ ...event, kind: 'labelled' as const })),
    ...cell.left.map((event) => ({ ...event, kind: 'left' as const })),
  ].sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind])
  const now = { released: 0, labelled: cell.tally.then, left: 0 }
  let bare = 0
  for (const { kind, quantity } of events) {
    if (kind === 'left') {
      const labelledHere = Math.max(0, now.labelled - (now.left - bare))
      bare += Math.max(0, quantity - labelledHere)
    }
    now[kind] += quantity
  }
  return bare
}

/** Of the garments without a label: the ones still in the house (it can go on), and the ones that left without. */
export function owedWhere(cell: { readonly released: number; readonly labelled: number; readonly gone: number; readonly leftBare: number }): { readonly here: number; readonly left: number } {
  const owed = labelsOwed(cell.released, cell.labelled)
  const left = Math.min(cell.leftBare, owed)
  return { here: Math.min(owed - left, Math.max(0, cell.released - cell.gone)), left }
}

/** Of `garments` of a cell (one basket's, one shipment's): as many as may be without a label. The labels name no garment, so it is asked of all. */
export const owedAmong = (owed: number, garments: number): number => Math.max(0, Math.min(owed, garments))

/**
 * Garments of a release were taken back: which notes "from elsewhere" go with them, and how much of each. First what the release said itself;
 * then what was said later of garments of that size, the newest first, as nobody can tell which garment it was said of. A garment that stays may
 * be asked for once more; one without a label is never hidden behind the note of another one. What an OTHER release said stays.
 */
export function notesTakenBack(notes: readonly { readonly id: string; readonly quantity: number; /** This release's own word, another release's, or said on a card. */ readonly by: 'THIS' | 'OTHER' | 'CARD' }[], takenBack: number): { readonly id: string; readonly quantity: number }[] {
  let left = takenBack
  return [...notes.filter((note) => note.by === 'THIS'), ...notes.filter((note) => note.by === 'CARD').reverse()].flatMap((note) => {
    const took = Math.min(left, note.quantity)
    left -= took
    return took > 0 ? [{ id: note.id, quantity: took }] : []
  })
}

/** Garments that were released before their label was on them, so nobody looked at it (quality/final/tiles labelNotLookedAt). */
export interface BareRelease {
  readonly releaseId: string
  readonly basketId: string | null
  /** Those still in the house: less what was taken back, and what left. */
  readonly garments: number
  /** Somebody said since that the label is on and good. */
  readonly looked: boolean
}
/**
 * The releases whose label is there now and still to be looked at. A basket is looked at whole: while one of its garments is owed a label
 * nobody is asked. The labels name no garment, so of a size with labels missing it is asked for as many as must have theirs, those whose own
 * basket has them first; and never for more than are in the house. `releases`: the oldest first.
 */
export function labelsToLookAt(cell: { readonly releases: readonly BareRelease[]; /** Of those in the house, without a label. */ readonly owedHere: number; /** Garments of the size in the house. */ readonly here: number; readonly hasOwn: (release: BareRelease) => boolean }): BareRelease[] {
  const open = cell.releases.filter((release) => !release.looked && release.garments > 0)
  let there = Math.min(cell.here, open.reduce((sum, release) => sum + release.garments, 0) - cell.owedHere)
  return [...open.filter(cell.hasOwn), ...open.filter((release) => !cell.hasOwn(release))].filter((release) => {
    if (release.garments > there) return false
    there -= release.garments
    return true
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
/** "It was sewn in before": who says it has the label before them. Every other word is of a label that may still come. */
export const saysItWasSewnIn = (reason: string): boolean => ELSEWHERE_REASONS.find(({ code }) => code === 'SEWN_IN')!.words.en === reason.trim()

/** A reason in the reader's language: one of the fixed ones (of the release, or of this list), else as it was written. */
export function elsewhereWords(reason: string, language: string | null | undefined): string {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  return [...ELSEWHERE_REASONS, ...LABEL_REASONS].find(({ words }) => words.en === reason)?.words[lang] ?? reason
}
