import type { Permission } from '../../core/permissions'
import { PRODUCTION_REWORK } from '../../production/rework/permissions'
import { PRODUCTION_SCRAP } from '../../production/scrap/permissions'
import { QUALITY_NCR_APPROVE, QUALITY_NCR_CLOSE, QUALITY_NCR_MANAGE } from '../ncr/permissions'
import type { NcrStage } from '../ncr/rules'

/**
 * A problem in one answer. The page asks one question ("What do we do?"); the answer writes the decision, makes the work and closes the
 * problem, by the nonconformance's own commands and rules (quality/ncr), which stay the last word. Pure.
 *
 *   REPAIR      back to a department; it is inspected again
 *   MAKE_AGAIN  this one is scrap, a new one is cut
 *   AS_IS       it is taken as it is
 *   SCRAP       it is thrown away, nothing new is made
 *
 * What throws goods away or takes them as they are always waits for a second person, never the one who answered; no size of the factory
 * and no code of the list loosens that here. Material of a supplier (back to them, a lower grade, stock to scrap) is answered on the
 * problem's own page, where its stock and the supplier's claim stand.
 */

export const PROBLEM_ANSWERS = ['REPAIR', 'MAKE_AGAIN', 'AS_IS', 'SCRAP'] as const
export type ProblemAnswer = (typeof PROBLEM_ANSWERS)[number]

/** The disposition behind each answer: garments in work are scrapped through their rework (they have no stock to move). */
export const ANSWER_OUTCOME: Readonly<Record<ProblemAnswer, 'REWORK' | 'USE_AS_IS'>> = Object.freeze({ REPAIR: 'REWORK', MAKE_AGAIN: 'REWORK', AS_IS: 'USE_AS_IS', SCRAP: 'REWORK' })
export const needsSecond = (answer: ProblemAnswer): boolean => answer !== 'REPAIR'

/** The rights an answer needs: to decide, and to make its work. */
export const ANSWER_RIGHTS: Readonly<Record<ProblemAnswer, readonly Permission[]>> = Object.freeze({
  REPAIR: [QUALITY_NCR_MANAGE, PRODUCTION_REWORK],
  MAKE_AGAIN: [QUALITY_NCR_MANAGE, PRODUCTION_REWORK, PRODUCTION_SCRAP],
  AS_IS: [QUALITY_NCR_MANAGE],
  SCRAP: [QUALITY_NCR_MANAGE, PRODUCTION_REWORK],
})
export const YES_RIGHT: Permission = QUALITY_NCR_APPROVE
export const CLOSE_RIGHT: Permission = QUALITY_NCR_CLOSE

export type AnswerHeld = 'NOT_IN_WORK' | 'NOT_WHOLE' | 'CRITICAL' | 'NO_WORDS'
export interface AnswerFacts {
  /** The problem is about garments of a work order, in whole pieces. */
  readonly inWork: boolean
  readonly wholePieces: boolean
  readonly critical: boolean
  /** The factory's list has an active disposition for each outcome. */
  readonly outcomes: ReadonlySet<string>
}

/** Why an answer does not fit this problem (not the person), or null. */
export function answerHeld(answer: ProblemAnswer, facts: AnswerFacts): AnswerHeld | null {
  if (!facts.outcomes.has(ANSWER_OUTCOME[answer])) return 'NO_WORDS'
  if (answer === 'AS_IS') return facts.critical ? 'CRITICAL' : null
  if (!facts.inWork) return 'NOT_IN_WORK'
  return facts.wholePieces ? null : 'NOT_WHOLE'
}

export const mayAnswer = (answer: ProblemAnswer, may: (permission: Permission) => boolean): boolean => ANSWER_RIGHTS[answer].every(may)

export const PROBLEM_TABS = ['TO_DECIDE', 'WORK', 'DONE'] as const
export type ProblemTab = (typeof PROBLEM_TABS)[number]
/** The tab of a problem: to decide until its answer stands and was said yes to, then its work, then done. */
export function tabOf(problem: { readonly stage: NcrStage; readonly left: number; readonly waitsForYes: boolean }): ProblemTab {
  if (problem.stage === 'CLOSED' || problem.stage === 'CANCELLED') return 'DONE'
  return problem.left > 0 || problem.waitsForYes ? 'TO_DECIDE' : 'WORK'
}

/** The words the record keeps for an answer without words of one's own. */
export const ANSWER_WORDS: Readonly<Record<ProblemAnswer, string>> = Object.freeze({ REPAIR: 'Repair it.', MAKE_AGAIN: 'Make it again; this one is scrap.', AS_IS: 'Take it as it is.', SCRAP: 'Scrap it.' })
