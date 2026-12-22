import type { CheckOutcome } from '@nexus/factory-domain/plant/statutory/rules'
import { isApiError } from '../../../lib/api/errors'
import type { CheckPlan } from '../preventive/api'
import type { MachineTab } from '../_tabs/MachineTabs'

/** Machines & safety › Checks due: the yearly checks of the law, the next one first. */

export interface CheckDialog {
  readonly plan: CheckPlan
  readonly performedOn: string
  readonly outcome: CheckOutcome
  readonly performedBy: string
  readonly remarks: string
  readonly paper: File | null
}

export interface ChecksModel {
  readonly plans: readonly CheckPlan[] | null
  readonly today: string | null
  readonly problem: string | null
  readonly prefix: string
  readonly tabs: readonly MachineTab[]
  readonly mayRecord: boolean
  /** A check that found the machine not good locks it and makes its repair: who may do both. */
  readonly mayLock: boolean
  readonly dialog: CheckDialog | null
  readonly busy: boolean
  readonly dialogProblem: string | null
}

export type ChecksAction = { readonly type: 'done'; readonly plan: CheckPlan } | { readonly type: 'dialog'; readonly dialog: CheckDialog } | { readonly type: 'send' } | { readonly type: 'close' } | { readonly type: 'retry' }
export type OnChecks = (action: ChecksAction) => void

/** What is late or comes soon, and the rest; each by its day. */
export function halves(plans: readonly CheckPlan[]): { readonly now: readonly CheckPlan[]; readonly later: readonly CheckPlan[] } {
  const byDay = [...plans].sort((a, b) => a.nextDueOn.localeCompare(b.nextDueOn) || a.id.localeCompare(b.id))
  return { now: byDay.filter((plan) => plan.due.state === 'OVERDUE' || plan.due.state === 'DUE_SOON'), later: byDay.filter((plan) => plan.due.state === 'PLANNED') }
}

/** The day must have come, the checker has a name, and a check that is not simply good says what was found. */
export const ready = (dialog: CheckDialog, today: string | null, mayLock: boolean): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(dialog.performedOn) && (today === null || dialog.performedOn <= today) && dialog.performedBy.trim() !== '' && (dialog.outcome === 'PASSED' || dialog.remarks.trim() !== '') && (dialog.outcome !== 'FAILED' || mayLock)

export const problemOf = (error: unknown): string => (!isApiError(error) || error.kind === 'unavailable' ? 'problem.offline' : error.kind === 'forbidden' ? 'problem.mayNot' : 'problem.failed')
