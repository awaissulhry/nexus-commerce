import { LABEL_REASONS } from '../../quality/release/basket'

/**
 * Labels still to print. A garment may be released before its label is on it (quality/release labelMayWait); from then on it is OWED one,
 * until its label is printed or somebody who may release says that it has one from elsewhere. One count for every page: the check of a
 * basket, the order, packing and the shipment. Pure.
 *
 *   labelled   the labels printed here, less those the printer did not print and nobody printed again, less the ones noted as missing,
 *              more the garments that carry a label from elsewhere, and what stood before labels were counted here (labelledThen)
 *   owed       what is released (less what was taken back) and has none
 */
export const LABEL_NOTE_KINDS = ['ELSEWHERE', 'MISSING'] as const
export type LabelNoteKind = (typeof LABEL_NOTE_KINDS)[number]

export interface At {
  readonly at: number
  readonly quantity: number
}
/** A print job that failed and stands so. */
export interface FailedPrint extends At {
  readonly id: string
}
export interface LabelTally {
  /** The labels of the first prints, since labels are counted here. */
  readonly printed: number
  /** The prints again, each with its moment. */
  readonly again: readonly At[]
  /** The failed print jobs that nobody paid for yet (openFailures). */
  readonly failed: readonly FailedPrint[]
  readonly elsewhere: number
  readonly missing: number
  /** Garments that count as labelled from the time before labels were counted here (labelledThen); 0 for a new work order. */
  readonly then: number
  /** The same labels one by one, each with its moment: a print and one from elsewhere more, a missing one less. */
  readonly log: readonly At[]
}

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

/** The garments of a cell that have their label. */
export const labelledOf = (tally: LabelTally): number =>
  Math.max(0, tally.then + tally.printed - openFailures(tally).reduce((sum, job) => sum + job.quantity, 0) - tally.missing + tally.elsewhere)

/** The garments of a cell that are released and have none. */
export const labelsOwed = (released: number, labelled: number): number => Math.max(0, released - labelled)

/**
 * The garments that left without a label, each time as it stood when they left: a label that is printed later is on none of them. Those with a
 * label are taken to leave first (nobody can say it of a batch), so it is never more than must have been.
 */
export function leftBare(cell: { readonly tally: Pick<LabelTally, 'then' | 'log' | 'again' | 'failed'>; /** The releases, and (less) what was taken back. */ readonly released: readonly At[]; readonly left: readonly At[] }): number {
  const order = { released: 0, labelled: 1, left: 2 } as const
  const events = [
    ...cell.released.map((event) => ({ ...event, kind: 'released' as const })),
    ...cell.tally.log.map((event) => ({ ...event, kind: 'labelled' as const })),
    ...openFailures(cell.tally).map((job) => ({ at: job.at, quantity: -job.quantity, kind: 'labelled' as const })),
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

/** The reason that says the label is on the garment already: those garments need none. Every other reason leaves it owed. */
export const saysItIsOnIt = (reason: string | null | undefined): boolean => LABEL_REASONS.find(({ code }) => code === 'ON_IT')!.words.en === reason?.trim()

/** The words one tap gives for "it has one from elsewhere" (or a person's own). The record keeps the English ones; a screen shows its reader's. */
export const ELSEWHERE_REASONS: readonly { readonly code: string; readonly words: { readonly en: string; readonly it: string; readonly ur: string } }[] = Object.freeze([
  { code: 'SEWN_IN', words: { en: 'It was sewn in before.', it: 'È stata cucita prima.', ur: 'یہ پہلے ہی سی دیا گیا تھا۔' } },
  { code: 'CUSTOMER', words: { en: 'The customer puts its own on.', it: 'Il cliente mette la sua.', ur: 'گاہک اپنا لیبل خود لگاتا ہے۔' } },
])
/** A reason in the reader's language: one of the fixed ones (of the release, or of this list), else as it was written. */
export function elsewhereWords(reason: string, language: string | null | undefined): string {
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  return [...ELSEWHERE_REASONS, ...LABEL_REASONS].find(({ words }) => words.en === reason)?.words[lang] ?? reason
}
