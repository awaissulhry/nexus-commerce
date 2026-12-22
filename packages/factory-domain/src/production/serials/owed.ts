import { LABEL_REASONS } from '../../quality/release/basket'

/**
 * Labels still to print. A garment may be released before its label is on it (quality/release labelMayWait); from then on it is OWED one,
 * until its label is printed or somebody who may release says that it has one from elsewhere. One count for every page: the check of a
 * basket, the order, packing and the shipment. Pure.
 *
 *   labelled   the labels printed here, less those the printer did not print and nobody printed again, less the ones noted as missing,
 *              more the garments that carry a label from elsewhere
 *   owed       what is released (less what was taken back) and has none
 */
export const LABEL_NOTE_KINDS = ['ELSEWHERE', 'MISSING'] as const
export type LabelNoteKind = (typeof LABEL_NOTE_KINDS)[number]

interface At {
  readonly at: number
  readonly quantity: number
}
export interface LabelTally {
  /** The labels of the first prints. */
  readonly printed: number
  /** The prints again, each with its moment. */
  readonly again: readonly At[]
  /** The print jobs that failed and stand so, each with its moment. */
  readonly failed: readonly At[]
  readonly elsewhere: number
  readonly missing: number
}

/** The labels of failed prints that no later print again made up for. */
export function notPrinted(tally: Pick<LabelTally, 'again' | 'failed'>): number {
  const again = [...tally.again].sort((a, b) => a.at - b.at).map((entry) => ({ ...entry }))
  let open = 0
  for (const job of [...tally.failed].sort((a, b) => a.at - b.at)) {
    let left = job.quantity
    for (const entry of again) {
      if (left === 0) break
      if (entry.at <= job.at) continue
      const took = Math.min(left, entry.quantity)
      entry.quantity -= took
      left -= took
    }
    open += left
  }
  return open
}

/** The garments of a cell that have their label. */
export const labelledOf = (tally: LabelTally): number => Math.max(0, tally.printed - notPrinted(tally) - tally.missing + tally.elsewhere)

/** The garments of a cell that are released and have none. */
export const labelsOwed = (released: number, labelled: number): number => Math.max(0, released - labelled)

/** Of those: the ones still in the house (a label can go on), and the ones that left without. */
export function owedWhere(cell: { readonly released: number; readonly labelled: number; readonly left: number }): { readonly here: number; readonly left: number } {
  const owed = labelsOwed(cell.released, cell.labelled)
  const here = Math.min(owed, Math.max(0, cell.released - cell.left))
  return { here, left: owed - here }
}

/** Of `garments` of a cell (one basket's, one shipment's): as many as may be without a label. The labels name no garment, so it is asked of all. */
export const owedAmong = (owed: number, garments: number): number => Math.max(0, Math.min(owed, garments))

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
