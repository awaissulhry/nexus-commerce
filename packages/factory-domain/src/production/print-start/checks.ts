import type { Issue } from '../../core/errors'
import type { ReleaseCheckCode, ReleaseChecklist } from '../work-orders/release'

/**
 * "Print and start the work" runs today's release checks first (owb- order workflow, S3 ss2 step 2.1; settle L1, plan.md § 5 A + H,
 * the Owner's yes 2026-11-28). Every work order of the order is checked; every problem is listed in words at once. Law, money,
 * structure and holds REFUSE (most are enforced by the database's work order guard too); only a material shortage and a credit
 * WARN let it go on (a shortage with a reason: today's materialOverride). Pure: apps/factory-api modules/production/print-start
 * reads each work order's checklist (today's checklistOf) and the credit and gate answers, and calls these.
 *
 *   STRUCTURE  REVISION, LABEL_TEMPLATE, WORK_CENTRES, BOM, CELLS, BATCH_NUMBER,  the product or the set-up is not ready
 *              WORK_ORDERS (the print cannot make its work orders)
 *   LAW        CERTIFICATE, the compliance gate                                   a law requirement (PPE certificate, a gate)
 *   MONEY      a credit HOLD                                                      the customer's credit (owr-s2-f15dep: never the deposit)
 *   HOLD       HOLDS                                                              a quality hold, a work order on hold (pick B)
 *   WARN       MATERIAL, a credit WARN, MEASUREMENTS                              go on (MATERIAL and MEASUREMENTS with a reason)
 *
 * owr-print-override (the Owner, 2026-12-04: "There could be instances where we completely avoid it or don't use a measurement sheet,
 * so I should be able to print anyway … in manufacturing, everything should be able to be overridden"): MEASUREMENTS — a made-to-measure
 * unit's own problems of the CELLS check (its style has no measurement template, made-to-measure not started for its template, the style
 * no longer flagged, the rider measured for another garment type: `cells/<id>/mtm`; its measures still wait for the factory review:
 * `cells/<id>/measures`; apps/factory-api work-orders/mtm-cells) — WARN like a material shortage, with a reason; every other CELLS
 * problem stays STRUCTURE. A body measurement page never reaches the floor: nothing here prints one.
 */

export const CHECK_CLASSES = ['STRUCTURE', 'LAW', 'MONEY', 'HOLD', 'WARN'] as const
export type CheckClass = (typeof CHECK_CLASSES)[number]

/**
 * The print's own checks beside today's release checks: the compliance gate, the customer's credit, and (owr-s3-27) WORK_ORDERS — the
 * work orders the print makes cannot be made (no site where the company has several plants, no number series …), in the press's words.
 */
export const PRINT_EXTRA_CHECKS = ['COMPLIANCE_GATE', 'CREDIT_HOLD', 'CREDIT_WARN', 'WORK_ORDERS'] as const
export type PrintExtraCheck = (typeof PRINT_EXTRA_CHECKS)[number]

/** owr-print-override: a made-to-measure unit's own problems of the CELLS check, listed by the print as this warning (see the head). */
export const MEASUREMENTS_WARNING = 'MEASUREMENTS' as const
export type PrintCheckCode = ReleaseCheckCode | PrintExtraCheck | typeof MEASUREMENTS_WARNING

/** owr-print-override: a CELLS problem that is the made-to-measure unit's own (`cells/<id>/mtm` or `cells/<id>/measures`). */
export const isMeasurementProblem = (issue: Pick<Issue, 'path'>): boolean => /^cells\/[^/]+\/(?:mtm|measures)$/.test(issue.path)

export const CHECK_CLASS: Readonly<Record<PrintCheckCode, CheckClass>> = Object.freeze({
  REVISION: 'STRUCTURE',
  LABEL_TEMPLATE: 'STRUCTURE',
  WORK_CENTRES: 'STRUCTURE',
  BOM: 'STRUCTURE',
  CELLS: 'STRUCTURE',
  BATCH_NUMBER: 'STRUCTURE',
  CERTIFICATE: 'LAW',
  COMPLIANCE_GATE: 'LAW',
  CREDIT_HOLD: 'MONEY',
  HOLDS: 'HOLD',
  MATERIAL: 'WARN',
  CREDIT_WARN: 'WARN',
  MEASUREMENTS: 'WARN',
  WORK_ORDERS: 'STRUCTURE',
})

/** One problem as the preview lists it and the refusal answers it (the Shape of build/briefs/owb-ss2.md). */
export interface PrintProblem {
  readonly code: string
  readonly class: CheckClass
  /** The work order it is about (null: the order's, e.g. the customer's credit). */
  readonly workOrderNumber: string | null
  readonly words: string
}

/** One work order's checklist (today's checklistOf, with no override), by its number. */
export interface WorkOrderChecks {
  /** owr-s3-27: null — a work order the print WILL make (the preview's dry run): it has no number yet. */
  readonly workOrderNumber: string | null
  readonly checklist: ReleaseChecklist
}

/** An extra problem of the print (the credit, the compliance gate), already in words. */
export interface ExtraProblem {
  readonly code: PrintExtraCheck
  readonly workOrderNumber: string | null
  readonly words: string
}

export interface PrintCheckAnswer {
  readonly problems: readonly PrintProblem[]
  /** A problem that is not a warning: the print is refused (409 with the list). */
  readonly refused: boolean
  /** A material shortage: the person goes on only with a reason (today's materialOverride.reason). */
  readonly needsMaterialReason: boolean
  /** owr-print-override: a made-to-measure unit without its measurements: the person goes on only with a reason (the release's measurementOverride). */
  readonly needsMeasurementReason: boolean
}

const wordsOf = (issue: Issue): string => issue.message

/**
 * Every problem of every work order (each BLOCKED check's problems, in the checks' order) and of the print, classed; refused when
 * one is not a WARN; a material shortage asks for a reason, and (owr-print-override) so does a made-to-measure unit's own CELLS
 * problem, listed as MEASUREMENTS.
 */
export function printProblems(checks: readonly WorkOrderChecks[], extras: readonly ExtraProblem[] = []): PrintCheckAnswer {
  const problems: PrintProblem[] = []
  for (const entry of checks) {
    for (const check of entry.checklist.checks) {
      if (check.state !== 'BLOCKED') continue
      for (const issue of check.problems) {
        const code: PrintCheckCode = check.code === 'CELLS' && isMeasurementProblem(issue) ? MEASUREMENTS_WARNING : check.code
        problems.push({ code, class: CHECK_CLASS[code], workOrderNumber: entry.workOrderNumber, words: wordsOf(issue) })
      }
    }
  }
  for (const extra of extras) problems.push({ code: extra.code, class: CHECK_CLASS[extra.code], workOrderNumber: extra.workOrderNumber, words: extra.words })
  return {
    problems,
    refused: problems.some((problem) => problem.class !== 'WARN'),
    needsMaterialReason: problems.some((problem) => problem.code === 'MATERIAL'),
    needsMeasurementReason: problems.some((problem) => problem.code === MEASUREMENTS_WARNING),
  }
}

/** The words the print answers with when it refuses (409), before the list. */
export const PRINT_REFUSED_WORDS = Object.freeze({
  en: 'The work cannot start yet: fix every problem below first (law, money and structure stop it; a material shortage goes on with a reason).',
  it: 'Il lavoro non può ancora partire: risolvi prima ogni problema qui sotto (legge, denaro e struttura lo fermano; una mancanza di materiale va avanti con un motivo).',
})

/** The words when a material shortage was not given its reason (409). */
export const MATERIAL_REASON_WORDS = Object.freeze({
  en: 'Material is short: say why the work starts anyway (the reason is kept on the release).',
  it: 'Manca del materiale: scrivi perché il lavoro parte comunque (il motivo resta sul rilascio).',
})

/** owr-print-override: the words when a made-to-measure unit without its measurements was not given its reason (409). */
export const MEASUREMENT_REASON_WORDS = Object.freeze({
  en: 'A made-to-measure piece goes on without its measurements: say why the work starts anyway (the reason is kept on the release).',
  it: 'Un capo su misura parte senza le sue misure: scrivi perché il lavoro parte comunque (il motivo resta sul rilascio).',
})
