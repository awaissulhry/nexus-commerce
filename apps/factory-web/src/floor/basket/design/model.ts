import type { Translate } from '../../../lib/i18n/messages'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { problemWordsOf } from '../refusal'
import type { BasketDesign, DesignPicture } from './api'

/**
 * owr-s5-20 step 7 (look W-82 (3) c; P/ui.js:297 designSheetHTML, P/office.js:172 the floor's window) — the design sheet without a
 * screen: Front · Back (each its picture, or the picture part's shirt mark), "Measurements (cm)" (each point in the floor's language,
 * its value in cm; none approved: one line that says so), "Details" (Product · Material · Size · Pieces; a value not decided: "Not decided
 * yet", as the basket page says it). Pure.
 */

export type DesignLoad =
  | { readonly state: 'reading' }
  | { readonly state: 'ready'; readonly design: BasketDesign }
  /** No network: the sheet needs it (nothing is kept on the phone). */
  | { readonly state: 'offline' }
  /** Refused or failed: the server's words when it gave some (a restricted order's "need to know"). */
  | { readonly state: 'failed'; readonly words: string | null }

export const DETAIL_KEYS = ['product', 'material', 'size', 'pieces'] as const
export type DetailKey = (typeof DETAIL_KEYS)[number]

export interface DesignSheetModel {
  readonly front: DesignPicture | null
  readonly back: DesignPicture | null
  readonly measurements: readonly { readonly key: string; readonly name: string; readonly value: string }[]
  /**
   * owr-s5-f2 (FLOOR finish audit row 7, the lead's A 12-03; P ui.js:300 `[['Size', it.size]]`): no approved measurement table for the
   * basket's size — the Measurements part shows its SIZE as P's sheet of a piece that is not a suit; null: a table, or no size known.
   * A made-to-measure suit's body measures never come here (measurement pages never FLOOR: the wall).
   */
  readonly sizeOnly: string | null
  /** Made to measure: the part says where the measurements are; null: a standard size. */
  readonly toMeasure: { readonly paper: boolean } | null
  /** Each detail's value; null: not decided yet. */
  readonly details: readonly { readonly key: DetailKey; readonly value: string | null }[]
}

/** A point's name in the floor's language (its own words when it has them), else its name. */
export const pointNameOf = (point: { readonly name: string; readonly nameI18n: Readonly<Record<string, string>> }, locale: string): string => point.nameI18n[locale]?.trim() || point.name

/** A value in cm as the floor writes a number: Italian with a comma ("52,5"), else a point. */
export const cmWordsOf = (cm: string, locale: string): string => (locale === 'it' ? cm.replace('.', ',') : cm)

export function designSheetOf(design: BasketDesign, locale: string): DesignSheetModel {
  const text = (value: string | null): string | null => (value && value.trim() ? value.trim() : null)
  return {
    front: design.front,
    back: design.back,
    measurements: design.measurements.map((point) => ({ key: point.code, name: pointNameOf(point, locale), value: cmWordsOf(point.cm, locale) })),
    sizeOnly: design.measurements.length === 0 && !design.toMeasure ? text(design.details.size) : null,
    toMeasure: design.toMeasure ?? null,
    details: [
      { key: 'product', value: text(design.details.product) },
      { key: 'material', value: text(design.details.material) },
      { key: 'size', value: text(design.details.size) },
      // owr-s5-20 step 16: the order line's pieces (P `it.qty`); none: not decided yet
      { key: 'pieces', value: design.details.pieces === null ? null : String(design.details.pieces) },
    ],
  }
}

/**
 * A read's problem as the window says it: no network, else failed. owr-s5-24 step 9 (b): a refusal or "not for you" (need to know) in the
 * floor's own words (`tb` = floor-basket; ../refusal.ts), never the office's English; anything else the window's own "could not be read".
 */
export function designProblemOf(problem: TaskProblem, tb: Translate): DesignLoad {
  if (problem.kind === 'offline') return { state: 'offline' }
  return { state: 'failed', words: problem.kind === 'forbidden' || problem.kind === 'refused' ? problemWordsOf(problem, tb) : null }
}
