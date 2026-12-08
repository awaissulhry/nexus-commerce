import { dataWords } from '../../../lib/floor-words/data-words'

/**
 * An inspection plan's checks as every floor bench answers them (lifted from B-W2b-105's In-line inspection for B-W2b-115's
 * Incoming inspection; B-W2b-109's final bench reads them through In-line's model): the check's words in the worker's
 * language, how the floor answers it, and a measurement's verdict by the numbers. Pure, so the tests hold them.
 *
 *   tap      pass / fail on the DS FloorChecklist (PASS_FAIL, PHOTO, SIGNATURE)
 *   value    a number on the DS QuantityPad (MEASUREMENT, COUNT) or a choice (CHOICE): the shared MeasureStep
 *   read     an instruction, read only
 *   office   free words: answered in the office (no typing on the floor)
 */

export interface CheckLabels {
  /** The check's code in its plan: with the English, it finds a starter check's standard words (`CHECK_FAMILIES`). */
  readonly code?: string | null
  readonly labelIt: string
  readonly labelEn: string
  /** Other floor languages, when the plan has them. */
  readonly labelI18n?: Readonly<Record<string, string>>
}

/**
 * owr-a-gh-floor-data-3 (glitch hunt, the floor's Urdu phase 2): the starter plans whose checks a floor bench shows (factory-domain
 * quality/plans/starter.ts — incoming leather, the in-line first piece, the final jacket check), as `floor-data` families. A code repeats
 * across plans with other English (DEFECT_PHOTO, ZIPS): every family is tried, the English picks the right one.
 */
export const CHECK_FAMILIES: readonly string[] = ['CHECK.INC-LEATHER', 'CHECK.INL-FIRST', 'CHECK.FIN-JACKET']

/**
 * The check's words in the worker's language: Italian for Italian, English for English; another floor language (Urdu) the plan's own
 * words for it, else — a starter check nobody renamed — the floor catalogue's (`dataWords`), else English.
 */
export function checkWords(check: CheckLabels, language: string): string {
  return dataWords({ code: check.code ?? null, labelIt: check.labelIt || check.labelEn, labelEn: check.labelEn || check.labelIt, labelI18n: check.labelI18n ?? null }, CHECK_FAMILIES, language)
}

/** How the floor answers a check: a tap (pass / fail), a value (measure, count, choice), read only (instruction), or in the office (words). */
export type CheckWay = 'tap' | 'value' | 'read' | 'office'

export function wayOf(check: { readonly type: string }): CheckWay {
  switch (check.type) {
    case 'MEASUREMENT':
    case 'COUNT':
    case 'CHOICE':
      return 'value'
    case 'INSTRUCTION':
      return 'read'
    case 'FREE_TEXT':
      return 'office'
    default:
      return 'tap'
  }
}

/** A measurement against its nominal ± tolerance, by the numbers (= factory-domain measuredOutcome; the database computes the same). */
export function measuredOutcome(value: string, nominal: string, tolerance: string): 'PASS' | 'FAIL' {
  const thousandths = (text: string) => Math.round(Number(text) * 1000)
  return Math.abs(thousandths(value) - thousandths(nominal)) <= thousandths(tolerance) ? 'PASS' : 'FAIL'
}

/** The verdict a value gets by itself: by the numbers for a measurement with a nominal and a tolerance; else the inspector says it. */
export function verdictOf(check: { readonly type: string; readonly nominal: string | null; readonly tolerance: string | null }, value: string): 'PASS' | 'FAIL' | null {
  if (check.type !== 'MEASUREMENT' || check.nominal === null || check.tolerance === null || value.trim() === '') return null
  return measuredOutcome(value, check.nominal, check.tolerance)
}

/** A typed number as the API takes it (a dot, up to three decimals). */
export function valueText(value: number, type: string): string {
  return type === 'COUNT' ? String(Math.round(value)) : String(Math.round(value * 1000) / 1000)
}
