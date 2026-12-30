import { said } from '../../core/errors'
import { inBoth, type CheckResult } from '../../core/overrides'
import type { ScanRefusal } from '../scans/rules'

/**
 * Steps in an operation (B-W2b-47; MES-102; design floor.operation "Steps in this operation": tick-off steps, each with who
 * and when; Finish is held until every required step is ticked). Pure rules; apps/factory-api modules/production/checklists
 * applies them. A tick is one append-only OperationChecklistResult row (the database's …_floor_work_w2b_guards).
 *
 * Where the steps come from: the steps themselves are the operation's instructions, whose own record comes with W2b-4
 * (production.instructions). Until then they are lines of the routing step's `instructions` (what the revision froze), in
 * one written form the office types in the routing:
 *
 *   [ ] TRIM_THREADS Trim the threads        a required step
 *   [o] POCKET_ZIP Close the pocket zip      a step that may stay open
 *   [p] PHOTO_FRONT Photo of the front       a required step proved by a photo (owb-fl-f1a: the quality step's photos)
 *
 * Any other line is plain instructions. An operation with no such line has no checklist and nothing changes for it.
 * W2b-4 replaces only `stepsOfInstructions` (one call in the API's checklists/store.ts).
 *
 * A wrong tick is never removed (append-only): the latest tick of a step stands, so a step ticked DONE by mistake is ticked
 * NOT_APPLICABLE, or taken off (TAKEN_OFF: the step is open again), and both stay on the record. The same outcome again writes
 * nothing. After the bundle's report at the operation the steps are closed. DONE and NOT_APPLICABLE satisfy a required step — but a photo step only by a tick WITH its photo
 * (`fileId`, the basket's QC photo route); a plain tick on it is refused in words, so the report waits for the photos.
 */

export const CHECKLIST_OUTCOMES = ['DONE', 'NOT_APPLICABLE', 'TAKEN_OFF'] as const
export type ChecklistOutcome = (typeof CHECKLIST_OUTCOMES)[number]

export const STEP_CODE = /^[A-Z0-9][A-Z0-9_-]{0,39}$/
const STEP_LINE = /^\s*\[( |o|p)\]\s+([A-Z0-9][A-Z0-9_-]{0,39})\s+(\S.{0,199}?)\s*$/

export interface ChecklistStep {
  readonly code: string
  readonly words: string
  readonly required: boolean
  /** true: a required step proved by a photo (`[p]`); only a tick with its photo meets it. Left out: a plain step. */
  readonly photo?: boolean
}

/** The steps written in a routing step's instructions, in their order; a code named twice counts once, the first. */
export function stepsOfInstructions(instructions: string | null): ChecklistStep[] {
  const steps = new Map<string, ChecklistStep>()
  for (const line of (instructions ?? '').split(/\r?\n/)) {
    const found = STEP_LINE.exec(line)
    if (found && !steps.has(found[2]!)) steps.set(found[2]!, { code: found[2]!, words: found[3]!, required: found[1] !== 'o', ...(found[1] === 'p' ? { photo: true } : {}) })
  }
  return [...steps.values()]
}

/** A tick as read: the row's facts, oldest first. */
export interface StepTick {
  readonly stepCode: string
  readonly outcome: ChecklistOutcome
  readonly workerId: string | null
  readonly stationId: string | null
  readonly serverTime: Date
}

/** The tick that stands for each step: the latest one; none when the latest took the tick off again. */
export function standingTicks<Tick extends Pick<StepTick, 'stepCode'> & { readonly outcome?: ChecklistOutcome }>(ticks: readonly Tick[]): Map<string, Tick> {
  const latest = new Map(ticks.map((tick) => [tick.stepCode, tick]))
  return new Map([...latest].filter(([, tick]) => tick.outcome !== 'TAKEN_OFF'))
}

/** A tick as the steps read it: its step, its photo when it carries one (OperationChecklistResult.fileId), and its outcome. */
export type StepTickFact = Pick<StepTick, 'stepCode'> & { readonly fileId?: string | null; readonly outcome?: ChecklistOutcome }

/**
 * The step is met by the tick that stands for it: any tick, but for a photo step only one with its photo — or, owr-ov-c5 (BLOCKS.md
 * C33), the team leader's "No photo possible": a NOT_APPLICABLE tick on a photo step, written only with the reason and the PIN
 * (apps/factory-api checklists/tick.ts passes NO_PHOTO; a plain tick on a photo step is refused, `photoNeededRefusal`).
 */
export const stepMet = (step: Pick<ChecklistStep, 'photo'>, standing: StepTickFact | undefined): boolean =>
  standing !== undefined && (step.photo !== true || (standing.fileId ?? null) !== null || standing.outcome === 'NOT_APPLICABLE')

/** The required steps the standing tick does not meet (none, or for a photo step one without its photo). */
export function openSteps(steps: readonly ChecklistStep[], ticks: readonly StepTickFact[]): ChecklistStep[] {
  const standing = standingTicks(ticks)
  return steps.filter((step) => step.required && !stepMet(step, standing.get(step.code)))
}

const refused = (code: ScanRefusal['code'], message: string, fix: string, final: boolean): ScanRefusal => ({ code, message, fix, final })

/** Nothing to take off: the step has no tick now. */
export const nothingTickedRefusal = (step: Pick<ChecklistStep, 'words'>): ScanRefusal => refused('CHECKLIST_NOT_TICKED', `${step.words}: this step has no tick to take off.`, 'Open the basket again.', true)

/** A tick on a tile of the final check that does not name the points that stood on the screen (quality/final/tiles tilePointsProblem). */
export const pointsRefusal = (message: string): ScanRefusal => refused('CHECKLIST_POINTS', message, said('Open the word and look at each point, then tick it.', 'Apri la parola, guarda ogni punto e poi spuntalo.'), true)

/** Finish is held while a required step is open; not final: it passes once they are ticked (a photo step: photographed). */
export function checklistHold(open: readonly ChecklistStep[], place: { readonly bundleCode: string }): ScanRefusal | null {
  if (open.length === 0) return null
  const named = open.slice(0, 3).map((step) => step.words).join(', ')
  const more = open.length > 3 ? ` and ${open.length - 3} more` : ''
  const photos = open.some((step) => step.photo === true)
  return refused(
    'CHECKLIST_OPEN',
    said(`Bundle ${place.bundleCode}: ${open.length === 1 ? 'one step is' : `${open.length} steps are`} not ${photos ? 'done' : 'ticked'} yet (${named}${more}).`, `Cesto ${place.bundleCode}: ${open.length === 1 ? 'un passo non è ancora' : `${open.length} passi non sono ancora`} ${photos ? (open.length === 1 ? 'fatto' : 'fatti') : open.length === 1 ? 'spuntato' : 'spuntati'} (${named}${more.replace(' and ', ' e altri ').replace(' more', '')}).`),
    photos ? 'Tick the steps and take the photos, then Finish.' : 'Tick the steps, then Finish.',
    false,
  )
}

/** A plain tick on a photo step: refused, final (a photo tick is another request: the step's camera). */
export const photoNeededRefusal = (step: Pick<ChecklistStep, 'words'>): ScanRefusal => refused('CHECKLIST_PHOTO_NEEDED', `${step.words}: this step is proved by a photo, not a tick.`, 'Take its photo with the camera on the step.', true)

/**
 * owr-ov-c5 (BLOCKS.md C33; the Owner's override rule of 12-03/04): "No photo possible" — a photo step passed without its photo, with a
 * reason, signed by the team leader (production.scan.override, the PIN after the reason). Its tick is NOT_APPLICABLE with no photo, which
 * meets the step (stepMet). Anyone else keeps `photoNeededRefusal`.
 */
export const NO_PHOTO = 'NO_PHOTO'
export const noPhotoCheck = (step: Pick<ChecklistStep, 'words'>): CheckResult => ({ code: NO_PHOTO, ...inBoth(`${step.words}: this step is proved by a photo. No photo possible? Say why; the team leader signs it.`, `${step.words}: questo passo si prova con una foto. La foto non è possibile? Di’ perché; firma il capo squadra.`), overridable: true })

export const stepUnknownRefusal = (code: string): ScanRefusal => refused('CHECKLIST_STEP_UNKNOWN', `${code} is not a step of this operation.`, 'Open the steps of the operation again.', true)

export const stepsClosedRefusal = (bundleCode: string): ScanRefusal => refused('CHECKLIST_REPORTED', `Bundle ${bundleCode} is reported at this operation: its steps are closed.`, 'Discard this tick. If something is wrong, ask a correction.', true)
