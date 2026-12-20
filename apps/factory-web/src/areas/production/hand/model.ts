import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Translate } from '../../../lib/i18n/messages'
import { handShortName, type TakenBack } from '../../../lib/team-hand/model'
import { giveBasketRequest, giveStepRequest, reassignRequest, SKILL_WARN, takeBackRequest, undoDoneForRequest, undoGiveOrderRequest, undoStartForRequest, type HandAssigned, type HandOrderGiven, type HandRequest, type HandScanAnswer } from '../../../lib/team-hand/requests'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import type { OfficeHandBasket, OfficeHandPerson, OfficeHands } from './api'

/**
 * S5 N25 — the office's hand acts without a screen (the basket window, the Teams person window): the state of each person under "Give it
 * to", who has a basket, what may still be given to a person, the warnings and refusals in words, and the Undo of each act as requests.
 */

export const HAND_NS = 'production-hand'

/** The rights of the hand acts: giving and taking back; Start for and Done for. */
export const GIVE_RIGHT = 'production.dispatch.manage'
export const BEHALF_RIGHT = 'production.scan.behalf'

export interface HandCan {
  readonly give: boolean
  readonly behalf: boolean
}
export const handCanOf = (permissions: readonly string[]): HandCan => ({ give: permissions.includes(GIVE_RIGHT), behalf: permissions.includes(BEHALF_RIGHT) })

// ---- "Give it to": a person and their state ----------------------------------------------------------------------------------------

/** HAS: this basket is theirs; WORKING: on another; GIVEN: was given another today; FREE: nothing and here; AWAY: not signed in today. */
export const PERSON_STATES = ['HAS', 'WORKING', 'GIVEN', 'FREE', 'AWAY'] as const
export type PersonState = (typeof PERSON_STATES)[number]

/** `code`: the basket the window is about (null: a whole order, so nobody "has it"). */
export function personStateOf(person: OfficeHandPerson, code: string | null): PersonState {
  if (code !== null && (person.working.includes(code) || person.given.includes(code))) return 'HAS'
  if (person.working.length > 0 || person.elsewhere) return 'WORKING'
  if (person.given.length > 0 || person.otherGiven) return 'GIVEN'
  return person.signedIn === false ? 'AWAY' : 'FREE'
}

export interface HandChip {
  readonly key: string
  /** The first name; the whole one when two share it. */
  readonly label: string
  readonly name: string
  readonly state: PersonState
}

/** The people a basket may go to, who has it first, then the read's order (names only: a site that names nobody lists nobody). */
export function handChipsOf(people: readonly OfficeHandPerson[], code: string | null): HandChip[] {
  const names = people.map((person) => person.name)
  const chips = people.flatMap((person): HandChip[] => (person.name === null ? [] : [{ key: person.key, name: person.name, label: handShortName(person.name, names), state: personStateOf(person, code) }]))
  return [...chips.filter((chip) => chip.state === 'HAS'), ...chips.filter((chip) => chip.state !== 'HAS')]
}

const rowsOf = (hands: OfficeHands): OfficeHandBasket[] => hands.orders.flatMap((order) => order.baskets)

/** Who has this basket now: the one who works on it, else the one it is given to today; null: nobody (or the site names nobody). */
export function holderKeyOf(hands: OfficeHands, bundleId: string): string | null {
  const row = rowsOf(hands).find((one) => one.bundleId === bundleId)
  if (!row) return null
  return (hands.people.find((person) => person.working.includes(row.code)) ?? hands.people.find((person) => person.given.includes(row.code)))?.key ?? null
}

// ---- "Give more": a basket, a whole order ------------------------------------------------------------------------------------------

export interface GiveOrderRow {
  readonly salesOrderId: string
  readonly number: string
  readonly words: string | null
  readonly picture: string | null
  /** Its baskets the person does not have yet. */
  readonly baskets: readonly OfficeHandBasket[]
}

/** The orders of the answer with a basket this person does not have yet, each with those baskets. */
export function giveMoreOf(hands: OfficeHands, personKey: string): GiveOrderRow[] {
  const person = hands.people.find((one) => one.key === personKey)
  const has = (code: string) => Boolean(person?.working.includes(code) || person?.given.includes(code))
  return hands.orders.flatMap((order): GiveOrderRow[] => {
    const baskets = order.baskets.filter((row) => !has(row.code))
    if (!order.salesOrderId || baskets.length === 0) return []
    return [{ salesOrderId: order.salesOrderId, number: order.number ?? order.customerCode ?? '', words: [order.subject, order.customerCode].filter(Boolean).join(' · ') || null, picture: order.picture?.src ?? null, baskets }]
  })
}

/** The order of an answer a basket belongs to (its name in the windows). */
export const basketOf = (hands: OfficeHands, bundleId: string): OfficeHandBasket | null => rowsOf(hands).find((row) => row.bundleId === bundleId) ?? null

// ---- warnings and refusals ---------------------------------------------------------------------------------------------------------

/** The warnings this web says in its own words (en / it); any other keeps the API's. */
export const HAND_WARNINGS = ['NOT_QUALIFIED', 'TAKE_OVER_RUNNING', 'OTHER_RUNNING', 'BASKET_OTHER_TEAM', 'PERSON_OTHER_TEAM'] as const
export const handWarningWords = (warnings: readonly OverrideWarning[], t: Translate): OverrideWarning[] =>
  warnings.map((warning) => (warning.code === SKILL_WARN ? { code: SKILL_WARN, words: t('anyway.NOT_QUALIFIED') } : (HAND_WARNINGS as readonly string[]).includes(warning.code) ? { code: warning.code, words: t(`anyway.${warning.code}`) } : warning))

/**
 * Video build PR-11 — the skills rule "warn" (409 `refusal/OVERRIDE_REASON_NEEDED`, alone): a warning of "Do it anyway…" as the hold's
 * NOT_QUALIFIED is, in the same words; its reason goes as the API's `overrideReason` (lib/team-hand/requests SKILL_WARN). Before, it was
 * said as a refusal with no way on. null: not that answer.
 */
export function handSkillWarnOf(error: unknown): OverrideWarning[] | null {
  if (!isApiError(error) || error.status !== 409 || error.issues.length !== 1) return null
  const issue = error.issues[0]!
  return issuePath(issue) === `refusal/${SKILL_WARN}` ? [{ code: SKILL_WARN, words: issue.message ?? '' }] : null
}

/** What a refusal asks past the codes already passed: the window never asks the same twice (a whole order asks step by step). */
export const askedNow = (warnings: readonly OverrideWarning[], passed: readonly string[]): OverrideWarning[] => warnings.filter((warning) => !passed.includes(warning.code))

/** The refusals said in this web's own words; any other keeps the API's (it names what to do), no answer: the page's line. */
const SAID_REFUSALS: readonly string[] = ['ALREADY_REPORTED', 'BUNDLE_NOT_OPEN', 'WHOLE_STEP_SHARED', 'NOT_GIVEN', 'NOTHING_TO_GIVE', 'NOTHING_TO_TAKE_BACK']
const refusalOf = (error: unknown) => (isApiError(error) ? error.issues.find((issue) => issuePath(issue).startsWith('refusal/')) : undefined)
const codeOf = (error: unknown): string => {
  const refusal = refusalOf(error)
  return refusal ? issuePath(refusal).slice('refusal/'.length) : ''
}

export function handRefusalWords(error: unknown, t: Translate): string {
  if (!isApiError(error)) return t('said.failed')
  const code = codeOf(error)
  if (SAID_REFUSALS.includes(code)) return t(`refused.${code}`)
  return refusalOf(error)?.message || error.issues[0]?.message || t(error.kind === 'conflict' || error.kind === 'not_found' ? 'said.changed' : 'said.failed')
}

/** No answer came back: the act may have been done, so the same act keeps its key. */
export const handLost = (error: unknown): boolean => isApiError(error) && error.kind === 'unavailable'

// ---- the Undo of each act ----------------------------------------------------------------------------------------------------------

/** One Undo, as the requests it sends in order (each built once: pressed again, the same keys). */
export type HandUndo = readonly HandRequest<unknown>[]

/** A give over a give goes back to the person it came from; any other is taken back. */
export const undoOfGive = (answer: HandAssigned, bundleId: string, override?: OverrideInput): HandUndo => [
  answer.backTo ? reassignRequest(answer.assignment, answer.backTo, override) : takeBackRequest({ assignmentId: answer.assignment.id, version: answer.assignment.version, bundleIds: [bundleId] }, override),
]
export const undoOfOrder = (answer: HandOrderGiven): HandUndo => [undoGiveOrderRequest(answer.groupId)]
/** What came back goes to the person again: each basket by one give, a whole step as the whole step. */
export const undoOfTakeBack = (workerId: string, taken: readonly TakenBack[], override?: OverrideInput): HandUndo => [
  ...taken.flatMap((one) => one.bundleIds.map((bundleId) => giveBasketRequest(workerId, [bundleId], override))),
  ...taken.flatMap((one) => one.wholeSteps.map((operationId) => giveStepRequest(workerId, operationId, override))),
]
export const undoOfStart = (answer: HandScanAnswer, clientScanId: string): HandUndo | null => (answer.scan ? [undoStartForRequest(answer.scan.id, clientScanId)] : null)
/** A Done for is undone by what it answered: its report, or the move of a step that was reported already (a second Done). */
export function undoOfDone(answer: HandScanAnswer, clientScanId: string): HandUndo | null {
  const doneId = answer.scan?.id ?? answer.movedGroupId
  return doneId ? [undoDoneForRequest(doneId, clientScanId)] : null
}

/** Why an Undo may not go any more: the reasons it says in its own words. */
export const UNDO_REFUSALS: readonly string[] = ['NOT_YOURS', 'NOT_LAST', 'UNDO_TOO_LATE', 'VOIDED_ALREADY', 'NEXT_REPORTED']

/** What an Undo that did not go says: its true reason; with none, somebody changed it after you, or no answer came. */
export function undoSaid(error: unknown, t: Translate): string {
  const code = codeOf(error)
  if (UNDO_REFUSALS.includes(code)) return t(`undo.${code}`)
  if (SAID_REFUSALS.includes(code)) return t(`refused.${code}`)
  return t(isApiError(error) && ['conflict', 'not_found', 'invalid'].includes(error.kind) ? 'undo.changed' : 'undo.failed')
}
