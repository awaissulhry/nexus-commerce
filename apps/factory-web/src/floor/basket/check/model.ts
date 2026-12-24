import type { BasketCheck, BasketHome, BasketRead, BasketRow, QualityStep, ReleaseWaitRead, StandingCheck } from '../api'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { asksNoLabelPoints } from '@nexus/factory-domain/production/serials/owed'
import { LABEL_POINTS } from '@nexus/factory-domain/quality/final/tiles'
import type { Translate } from '../../../lib/i18n/messages'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { PinProblem } from '../../tasks/shared/view/TaskParts'

/**
 * The final check on the phone (pure): the tiles and their points, when "Done" at Quality is "Passed and release", the press with its
 * PIN, what a checked basket still waits for, and the home's "To check".
 *
 * A tick says what the person looked at: a tile with points (Zips, Labels, Armour; at Packing the hang tag, the paper for the user, the
 * bag) shows them before the tick, and the tick carries them. The signed check is made of the signer's own ticks (the server's rule).
 */

/** How a tick writes a point that does not exist on this garment (factory-domain quality/final/tiles NOT_ON_IT). */
const NOT_ON_IT = 'NA_'

export type StepPoint = NonNullable<QualityStep['points']>[number]
export const pointsOf = (step: Pick<QualityStep, 'points'>): readonly StepPoint[] => step.points ?? []

/** The tile opens its points before the tick; a plain step is ticked by its tap. */
export const opensPoints = (step: Pick<QualityStep, 'points' | 'photo'>): boolean => !step.photo && pointsOf(step).length > 0

/** The tiles of the garment check that nobody answered yet: not a photo, and not the label that is not on it yet. */
export const openTiles = (steps: readonly QualityStep[]): QualityStep[] => steps.filter((step) => opensPoints(step) && !step.done && !step.toCome)

/** The points a tick carries: every one that stood on the screen, good, or not on this garment. */
export const marksOf = (step: Pick<QualityStep, 'points'>, notOnIt: readonly string[]): string[] => pointsOf(step).map(({ code }) => (notOnIt.includes(code) ? `${NOT_ON_IT}${code}` : code))

/** The step as this phone shows it after a tick (the read says it at the next read). */
export function ticked(steps: readonly QualityStep[], code: string, notOnIt: readonly string[] = []): QualityStep[] {
  return steps.map((step) =>
    step.code === code
      ? { ...step, done: true, ticked: true, ...(step.points ? { points: step.points.map((point) => ({ ...point, answer: notOnIt.includes(point.code) ? ('NOT_ON_IT' as const) : ('GOOD' as const) })) } : {}) }
      : step,
  )
}

/** A tick taken off again (by mistake): the step is open, and so are its points. */
export function takenOff(steps: readonly QualityStep[], code: string): QualityStep[] {
  return steps.map((step) => (step.code === code ? { ...step, done: false, ticked: false, ...(step.points ? { points: step.points.map((point) => ({ ...point, answer: null })) } : {}) } : step))
}

/**
 * What a tap on a tile does: the camera, the points sheet, a tick, or the tick off again. A photo that is taken stays. A tile with
 * points opens its sheet either way (there the tick is given, or taken off).
 */
export function tapOf(step: QualityStep): 'photo' | 'points' | 'tick' | 'takeOff' | null {
  if (step.photo) return step.done ? null : 'photo'
  if (opensPoints(step)) return 'points'
  return step.done ? 'takeOff' : 'tick'
}

/** The basket is passed and released on this page by this reader: its tiles here, and the rights to check and to release. */
export const passesHere = (check: BasketRead['check']): boolean => check?.way?.way === 'TILES' && check.rights?.mayPass === true && check.standing === null

/** The basket is checked on the check's own page (a sampling plan, or a check of the whole order under way): this page says so. */
export const checkedOnItsPage = (check: BasketRead['check']): boolean => check?.way?.way === 'PAGE' && check.way.why !== 'PART'

/** The check that is signed while its release still waits. */
export const waitingCheckOf = (check: BasketRead['check']): StandingCheck | null => (check?.standing && check.standing.release === null ? check.standing : null)

/** What the release of a basket that is not checked yet would wait for: said before anybody signs. */
export const waitsAheadOf = (check: BasketRead['check']): readonly ReleaseWaitRead[] => (passesHere(check) ? (check?.rights?.waits ?? []) : [])

/** The facts in the words of a label that cannot print: the size, the printer and what it holds, the label's own size. */
export const labelFactsOf = (why: ReleaseWaitRead['labelWhy'], parts = ''): Readonly<Record<string, string>> => ({
  parts,
  size: why?.size ?? '',
  printer: why?.printer?.code ?? '',
  holds: why?.printer ? `${why.printer.widthMm} × ${why.printer.heightMm}` : '',
  label: why?.label ? `${why.label.widthMm} × ${why.label.heightMm}` : '',
})

/** A label nobody can print here: this reader may release the basket without it, and says why. */
export const mayGoWithout = (wait: Pick<ReleaseWaitRead, 'pass' | 'mine'>): boolean => Boolean(wait.pass) && wait.mine === true

/** The waits that still stand when the reason for a missing label is given. */
export const stillWaits = <Wait extends Pick<ReleaseWaitRead, 'pass' | 'mine'>>(waits: readonly Wait[], labelReason: string | null | undefined): readonly Wait[] => (labelReason ? waits.filter((wait) => !mayGoWithout(wait)) : waits)

/** The press's own `override`: the reason, under the codes of what it passes; null: nothing to pass, or no reason. */
export function withoutLabel(waits: readonly Pick<ReleaseWaitRead, 'pass' | 'mine'>[], labelReason: string | null | undefined): OverrideInput | null {
  const codes = [...new Set(waits.flatMap((wait) => (mayGoWithout(wait) ? [wait.pass!] : [])))]
  return labelReason && codes.length > 0 ? { reason: labelReason, codes } : null
}

/**
 * The tiles while the garment has no label: the label's own tile asks nothing ("its label is still to come"), and holds nothing. Said to be on
 * the garment already, it is looked at like every other one.
 */
export const withoutItsLabel = (steps: readonly QualityStep[], check: BasketRead['check'], labelReason: string | null | undefined): readonly QualityStep[] =>
  asksNoLabelPoints(passesHere(check) && check?.rights?.labelToCome, labelReason)
    ? steps.map((step) => (pointsOf(step).length > 0 && pointsOf(step).every(({ code }) => (LABEL_POINTS as readonly string[]).includes(code)) ? { ...step, done: true, toCome: true, points: pointsOf(step).map(({ code }) => ({ code, answer: 'NOT_ON_IT' as const })) } : step))
    : steps

/** The press of this reader releases too: nothing is missing (or its reason is given), and no rule asks another person for it. */
export const releasesToo = (check: BasketRead['check'], labelReason?: string | null): boolean => passesHere(check) && stillWaits(waitsAheadOf(check), labelReason).length === 0 && check?.rights?.secondName !== true

// ---- what the release waits for ---------------------------------------------------------------------------------------------------

/** The words of a wait on the phone (floor-basket `check.wait.<key>`): never the server's sentence with its numbers and articles. */
export const WAIT_WORDS = ['DOCUMENTS', 'CERTIFICATE', 'COMPLIANCE', 'LOTS', 'LABELS'] as const
export type WaitWords = (typeof WAIT_WORDS)[number] | 'other'
export const waitWordsOf = (code: string): WaitWords => WAIT_WORDS.find((key) => key === code) ?? 'other'

/** What is missing, once each, as words to put in a sentence (floor-basket `check.missing.<key>`). */
export const missingOf = (waits: readonly Pick<ReleaseWaitRead, 'code'>[]): WaitWords[] => [...new Set(waits.filter((wait) => wait.code !== 'SECOND_PERSON').map((wait) => waitWordsOf(wait.code)))]

/** "Not released yet: the certificate is missing." — null: nothing is missing. */
export function notReleasedWords(tb: Translate, waits: readonly Pick<ReleaseWaitRead, 'code'>[], locale: string): string | null {
  const missing = missingOf(waits)
  if (missing.length === 0) return null
  return tb('check.notReleased', { count: missing.length, missing: new Intl.ListFormat(locale, { type: 'conjunction' }).format(missing.map((key) => tb(`check.missing.${key}`))) })
}

/** The waits of a checked basket without the second person (that one has its own line and its people). */
export const plainWaitsOf = (standing: StandingCheck): ReleaseWaitRead[] => standing.waits.filter((wait) => wait.code !== 'SECOND_PERSON')

/** Who is named for a wait: the first person the office may name; null: "the office". */
export const nameOf = (people: ReleaseWaitRead['people']): string | null => people.find((person) => person.name !== null)?.name ?? null

// ---- the press and its PIN --------------------------------------------------------------------------------------------------------

/** "Passed and release" (or a second person's "Release") as the page holds it: one client id for every try. */
export interface SignHeld {
  readonly act: 'pass' | 'release'
  readonly body: { readonly clientEventId: string; readonly workOrderOperationId?: string; readonly notMakerStatement?: true; /** Why it goes without a garment label. */ readonly override?: OverrideInput }
  /** 'statement': the site's records name no worker, so the person says they did not make it; 'pin': the API asked the PIN. */
  readonly stage: 'statement' | 'sending' | 'pin'
  readonly busy: boolean
  readonly pinProblem: PinProblem
}

export function signOpened(input: { readonly act: SignHeld['act']; readonly clientEventId: string; readonly operationId: string | null; readonly check: BasketCheck | null; /** Why it goes without a garment label, when none can be printed here. */ readonly labelReason?: string | null }): SignHeld {
  const asks = input.act === 'pass' && input.check?.rights?.statementNeeded === true
  const override = withoutLabel(input.act === 'pass' ? waitsAheadOf(input.check) : (waitingCheckOf(input.check)?.waits ?? []), input.labelReason)
  return {
    act: input.act,
    body: { clientEventId: input.clientEventId, ...(input.act === 'pass' && input.operationId ? { workOrderOperationId: input.operationId } : {}), ...(override ? { override } : {}) },
    stage: asks ? 'statement' : 'sending',
    busy: !asks,
    pinProblem: null,
  }
}

/** The answer of a try: the PIN is asked, or a problem to say (null: it went through). */
export function signAfter(held: SignHeld, problem: TaskProblem | null): SignHeld | null {
  return problem?.kind === 'stepUp' ? { ...held, stage: 'pin', busy: false, pinProblem: held.stage === 'pin' ? 'unavailable' : null } : null
}

// ---- the home: "To check" -----------------------------------------------------------------------------------------------------------

export interface ToCheck {
  /** The baskets at the quality step, then the checked ones whose release waits. */
  readonly rows: readonly BasketRow[]
  /** The other baskets of this department (no check stands on them). */
  readonly rest: readonly BasketRow[]
}

/** The home of a person who checks: the baskets to check as ONE list; null: not such a person, or nothing to check here. */
export function toCheckOf(home: Pick<BasketHome, 'checks'>, here: readonly BasketRow[]): ToCheck | null {
  if (!home.checks) return null
  const waits = home.checks.waits.filter((row) => !here.some((one) => one.bundleId === row.bundleId))
  const rows = [...here.filter((row) => row.check), ...waits]
  return rows.length > 0 ? { rows, rest: here.filter((row) => !row.check) } : null
}
