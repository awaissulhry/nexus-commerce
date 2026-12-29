import type { ProblemAnswer } from '@nexus/factory-domain/quality/problems/rules'
import { isApiError } from '../../../lib/api/errors'
import type { StepUpState } from '../_shared/hooks'
import type { ProblemTabId } from '../_tabs/ProblemTabs'
export { whenOf } from '../../plant/repairs/model'
import type { Problem, ProblemDetail, ProblemList, StoppedHold, Stopped, Told, ToldRow } from './api'

/** Problems: what the page reads from its rows, without React. */

export const NS = 'quality-problems'
export const EVENTS = ['ncr.created', 'ncr.changed', 'ncr.stage_changed', 'ncr.decision_changed', 'ncr.containment_changed', 'ncr.hold_closed', 'quality.hold_placed', 'quality.hold_released', 'work_order_hold.placed', 'work_order_hold.lifted', 'workorder.status_changed'] as const

export type OwnTab = Exclude<ProblemTabId, 'work'>
export const ownTab = (asked: string | null, tabs: readonly ProblemTabId[]): OwnTab => {
  const own = tabs.filter((tab): tab is OwnTab => tab !== 'work')
  return own.find((tab) => tab === asked) ?? own[0] ?? 'decide'
}

export const SHOWS = ['all', 'mine', 'floor', 'customer', 'supplier'] as const
export type Show = (typeof SHOWS)[number]
/** Where a problem was found decides its chip: at a customer, at the supplier's delivery, else inside. */
export const showsIn = (problem: Pick<Problem, 'foundAt' | 'supplier' | 'mine'>, show: Show): boolean =>
  show === 'all' ? true : show === 'mine' ? problem.mine : show === 'customer' ? problem.foundAt === 'CUSTOMER' : show === 'supplier' ? problem.foundAt === 'INCOMING' || problem.supplier !== null : problem.foundAt !== 'CUSTOMER' && problem.foundAt !== 'INCOMING'
/** The chips that have something to show, "all" always. */
export const chipsOf = (problems: readonly Problem[]): readonly Show[] => {
  const chips = SHOWS.filter((show) => show === 'all' || problems.some((problem) => showsIn(problem, show)))
  return chips.length > 2 ? chips : []
}

export const piecesOf = (problem: Pick<Problem, 'quantity'>): string => problem.quantity.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')

export interface AnswerDraft {
  readonly answer: ProblemAnswer | null
  readonly stepId: string | null
  readonly words: string
}
export const NO_DRAFT: AnswerDraft = { answer: null, stepId: null, words: '' }
export const stepOf = (detail: ProblemDetail, draft: AnswerDraft) => detail.steps.find((step) => step.id === draft.stepId) ?? detail.steps.find((step) => step.proposed) ?? null
/** Steps by department: the last step of each, so the choice is a short list of departments. */
export const departmentsOf = (detail: ProblemDetail): readonly { readonly id: string; readonly name: string }[] => {
  const last = new Map<string, string>()
  for (const step of detail.steps) last.set(step.department ?? step.name, step.id)
  const picked = detail.steps.find((step) => step.proposed)
  return [...last].map(([name, id]) => ({ id: picked && (picked.department ?? picked.name) === name ? picked.id : id, name }))
}

export interface NewProblem {
  /** The plant, asked only where there are several and none is chosen at the top; null: not asked, or not answered yet. */
  readonly siteId: string | null
  readonly title: string
  readonly words: string
  readonly code: string
  readonly quantity: string
  readonly critical: boolean
  readonly stop: boolean
  readonly photo: File | null
}
export const NEW_PROBLEM: NewProblem = { siteId: null, title: '', words: '', code: '', quantity: '', critical: false, stop: false, photo: null }
/** `plants`: how many the window asks about (0: it does not ask). What has a code is at the plant where it is. */
export const raiseHeld = (draft: NewProblem, plants = 0): string | null => (plants > 1 && draft.siteId === null && draft.code.trim() === '' ? 'raise.heldPlant' : draft.title.trim().length < 3 ? 'raise.heldTitle' : draft.stop && draft.code.trim() === '' ? 'raise.heldCode' : draft.quantity.trim() !== '' && !/^[1-9]\d{0,4}$/.test(draft.quantity.trim()) ? 'raise.heldQuantity' : null)

export interface ProblemsModel {
  readonly tab: OwnTab
  readonly tabs: readonly ProblemTabId[]
  readonly prefix: string
  readonly now: string
  readonly list: ProblemList | null
  /** Answered, and their work goes on (or waits for the closing). */
  readonly going: readonly Problem[] | null
  readonly show: Show
  readonly detail: ProblemDetail | null
  readonly photos: readonly string[] | null
  readonly pickedId: string | null
  readonly draft: AnswerDraft
  readonly stopped: Stopped | null
  readonly told: Told | null
  readonly awayToo: boolean
  readonly problem: string | null
  readonly busyId: string | null
  readonly raise: NewProblem | null
  /** The plants it may be at, when none is chosen at the top. */
  readonly raisePlants: readonly { readonly id: string; readonly name: string }[]
  readonly raiseBusy: boolean
  readonly raiseProblem: string | null
  readonly mayStop: boolean
  readonly mayRaise: boolean
  readonly stepUp: StepUpState
}

export type ProblemsAction =
  | { readonly type: 'pick'; readonly id: string | null }
  | { readonly type: 'show'; readonly show: Show }
  | { readonly type: 'draft'; readonly draft: AnswerDraft }
  | { readonly type: 'answer'; readonly close: boolean }
  | { readonly type: 'press'; readonly press: 'yes' | 'carry' | 'takeBack' | 'close' | 'mistake' | 'again' }
  | { readonly type: 'raise'; readonly draft: NewProblem | null }
  | { readonly type: 'raiseSend' }
  | { readonly type: 'letGo'; readonly hold: StoppedHold }
  | { readonly type: 'told'; readonly row: ToldRow; readonly away: boolean }
  | { readonly type: 'listen'; readonly row: ToldRow }
  | { readonly type: 'toProblem'; readonly row: ToldRow }
  | { readonly type: 'awayToo'; readonly on: boolean }
  | { readonly type: 'retry' }
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'codeClose' }
export type OnProblems = (action: ProblemsAction) => void

const REFUSED = new Set(['PROBLEM_NOT_NOW', 'PROBLEM_NOT_IN_WORK', 'PROBLEM_NOT_WHOLE', 'PROBLEM_CRITICAL', 'PROBLEM_NO_WORDS', 'PROBLEM_OPEN_ACTION', 'PROBLEM_NO_STEP', 'PROBLEM_WAITS', 'PROBLEM_OWN_ANSWER'])
/** What went wrong, as a key of the page's words. */
export function problemOf(error: unknown): string {
  if (!isApiError(error)) return 'problem.other'
  const path = error.issues.map((issue) => String(issue.path))
  const refusal = path.find((one) => one.startsWith('refusal/'))?.slice('refusal/'.length)
  if (refusal && REFUSED.has(refusal)) return `problem.${refusal}`
  if (path.includes('body/code')) return 'problem.code'
  if (error.kind === 'forbidden') return 'problem.forbidden'
  if (error.kind === 'conflict') return 'problem.moved'
  if (error.kind === 'unavailable') return 'problem.offline'
  return 'problem.other'
}
