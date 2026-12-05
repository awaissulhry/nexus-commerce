import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { Translate } from '../../lib/i18n/messages'
import type { OverrideWarning } from '../../lib/window-shell/override'
import type { StepUpOutcome } from '../tasks/shared/step-up'
import type { TaskOutcome, TaskProblem } from '../tasks/shared/task-api'
import type { PinProblem } from '../tasks/shared/view/TaskParts'
import type { QualityStep } from './api'

/**
 * owr-a-ns5 (no-stops S5; design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/research-BUILD-A.md row 2, plan-BUILD-A.md; BLOCKS
 * C33) — "No photo possible" on a photo step of the Quality card, pure. Before, with no photo (a broken camera, a piece that cannot be
 * shot) the basket went on only by a hand move or a skipped step, which dropped the WHOLE quality check. Now, for a reader the read
 * allows (`can.noPhoto`: production.scan.override at the site — the team leader) and only online:
 *   1. the card's low line "No photo possible: ‹step›…" opens the floor's "Do it anyway…" (BASE's FloorDoItAnyway) with the step named
 *   2. its "Sign: no photo" sends the tick with the reason (basket/api tickNoPhoto, ONE client id for every try)
 *   3. the API asks the person's own PIN (403 `stepUp`): the floor's PIN step takes the window's place, `POST /floor/step-up`, then the
 *      SAME tick again — the step is met by a NOT_APPLICABLE tick with no photo, audited `overridden`
 * A worker's phone draws no line (the team leader opens the basket on their own phone and signs there). Cancel sends nothing.
 */

export const NO_PHOTO_CODE = 'NO_PHOTO'

/** The step a "No photo possible" is for. */
export interface NoPhotoStep {
  readonly code: string
  readonly words: string
}

/** The act the page holds: the step, the tick's body (one client id), the reason once given, and where it stands. */
export interface NoPhotoHeld {
  readonly step: NoPhotoStep
  readonly body: { readonly code: string; readonly workOrderOperationId: string; readonly stepCode: string; readonly clientEventId: string }
  /** The reason the window gave (null: the window still asks it). */
  readonly override: OverrideInput | null
  /** 'reason': the "Do it anyway…" window; 'stepUp': the floor's PIN step in its place (the API's 403 `stepUp`). */
  readonly stage: 'reason' | 'stepUp'
  readonly busy: boolean
  readonly pinProblem: PinProblem
}

/** The photo steps still open that this reader may sign "No photo possible" for (none offline, none without the right). */
export function noPhotoStepsOf(steps: readonly Pick<QualityStep, 'code' | 'words' | 'photo' | 'done'>[], can: { readonly noPhoto?: boolean | undefined }, online: boolean): NoPhotoStep[] {
  if (!online || can.noPhoto !== true) return []
  return steps.filter((step) => step.photo && !step.done).map((step) => ({ code: step.code, words: step.words }))
}

/** The act held when the line is tapped: the tick's body under ONE client id (the reason and the PIN send the same body again). */
export function noPhotoOpened(step: NoPhotoStep, basket: { readonly code: string; readonly workOrderOperationId: string }, clientEventId: string): NoPhotoHeld {
  return { step, body: { code: basket.code, workOrderOperationId: basket.workOrderOperationId, stepCode: step.code, clientEventId }, override: null, stage: 'reason', busy: false, pinProblem: null }
}

/** The window's line in the floor's words (the step named; never the server's English). */
export const noPhotoWarnings = (step: NoPhotoStep, tb: Translate): OverrideWarning[] => [{ code: NO_PHOTO_CODE, words: tb('anyway.NO_PHOTO', { step: step.words }) }]

/** The override the window's reason makes: always the NO_PHOTO code (the window may list only it). */
export const noPhotoOverride = (override: OverrideInput): OverrideInput => ({ reason: override.reason, codes: [NO_PHOTO_CODE] })

/** What the tick's answer means for the page: the step met, the PIN asked, or a problem to say. */
export type NoPhotoNext = { readonly kind: 'done' } | { readonly kind: 'stepUp' } | { readonly kind: 'failed'; readonly problem: TaskProblem }

export function noPhotoNext(answer: TaskOutcome<unknown>): NoPhotoNext {
  if (answer.ok) return { kind: 'done' }
  return answer.problem.kind === 'stepUp' ? { kind: 'stepUp' } : { kind: 'failed', problem: answer.problem }
}

/** A PIN that did not open the window, in the PIN step's own words (signed out: the page ends the session). */
export function noPhotoPinProblem(proved: StepUpOutcome): PinProblem | 'signedOut' | null {
  if (proved.ok) return null
  return proved.problem
}
