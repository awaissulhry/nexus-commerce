import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { z } from 'zod'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Translate } from '../../../lib/i18n/messages'
import { handShortName, type HandBasket, type TakenBack } from '../../../lib/team-hand/model'
import { giveBasketRequest, giveStepRequest, reassignRequest, takeBackRequest, undoGiveOrderRequest, undoStartForRequest, type HandAssigned, type HandOrderGiven, type HandRequest, type HandScanAnswer } from '../../../lib/team-hand/requests'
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
/** Moving a basket back (what a Done for that moved nothing by hand is put right with). */
export const ROUTE_RIGHT = 'production.baskets.route'

export interface HandCan {
  readonly give: boolean
  readonly behalf: boolean
  readonly back: boolean
}
export const handCanOf = (permissions: readonly string[]): HandCan => ({ give: permissions.includes(GIVE_RIGHT), behalf: permissions.includes(BEHALF_RIGHT), back: permissions.includes(ROUTE_RIGHT) })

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
  warnings.map((warning) => ((HAND_WARNINGS as readonly string[]).includes(warning.code) ? { code: warning.code, words: t(`anyway.${warning.code}`) } : warning))

/** What a refusal asks past the codes already passed: the window never asks the same twice (a whole order asks step by step). */
export const askedNow = (warnings: readonly OverrideWarning[], passed: readonly string[]): OverrideWarning[] => warnings.filter((warning) => !passed.includes(warning.code))

/** The refusals said in this web's own words; any other keeps the API's (it names what to do), no answer: the page's line. */
const SAID_REFUSALS = ['ALREADY_REPORTED', 'BUNDLE_NOT_OPEN', 'WHOLE_STEP_SHARED', 'NOT_GIVEN', 'NOTHING_TO_GIVE', 'NOTHING_TO_TAKE_BACK'] as const
export function handRefusalWords(error: unknown, t: Translate): string {
  if (!isApiError(error)) return t('said.failed')
  const refusal = error.issues.find((issue) => issuePath(issue).startsWith('refusal/'))
  const code = refusal ? issuePath(refusal).slice('refusal/'.length) : null
  if (code && (SAID_REFUSALS as readonly string[]).includes(code)) return t(`refused.${code}`)
  return refusal?.message || error.issues[0]?.message || t(error.kind === 'conflict' || error.kind === 'not_found' ? 'said.changed' : 'said.failed')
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

/**
 * A Done for that the server recorded as a move (the step was reported already) is undone as that move. A report itself has no Undo in
 * the office (the scans' undo is the floor device's own): the basket is moved back to the step it was done at, which the history says as
 * "Sent back" — its button says so ("Move it back"), never "Undo". null: the person may not move baskets back.
 */
export function backOfDone(answer: HandScanAnswer, basket: Pick<HandBasket, 'bundleId' | 'operationId'>, can: HandCan, clientEventId: string): { readonly kind: 'undo' | 'moveBack'; readonly requests: HandUndo } | null {
  if (answer.movedGroupId) return { kind: 'undo', requests: [{ method: 'POST', path: `/production/baskets/moves/${encodeURIComponent(answer.movedGroupId)}/undo`, body: { clientEventId }, schema: z.unknown(), idempotencyKey: clientEventId }] }
  if (!can.back || !basket.operationId) return null
  return { kind: 'moveBack', requests: [{ method: 'POST', path: '/production/baskets/move', body: { bundleIds: [basket.bundleId], toOperationId: basket.operationId, kind: 'BACK', reason: 'MISTAKE', clientEventId }, schema: z.unknown(), idempotencyKey: clientEventId }] }
}

/** What an Undo that did not go says: somebody changed it after you, or no answer. */
export const undoSaid = (error: unknown): 'undo.changed' | 'undo.failed' => (isApiError(error) && ['conflict', 'not_found', 'invalid'].includes(error.kind) ? 'undo.changed' : 'undo.failed')
