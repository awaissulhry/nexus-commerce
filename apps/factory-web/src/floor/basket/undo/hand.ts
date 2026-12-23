import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { giveBasketRequest, giveStepRequest, reassignRequest, takeBackRequest, undoGiveOrderRequest, undoStartForRequest, type HandRequest } from '../../../lib/team-hand/requests'
import { undoAsksOf } from '../../leader/give'
import { floorWrite, seg, type TaskProblem } from '../../tasks/shared/task-api'
import { answerLost, sendHand } from '../api'
import type { FloorQueue } from '../../queue/queue'
import type { DoneUndoQueue } from './done'
import { doneTargetOf, doneUndoSaid, type GiveEntry, type StartForEntry, type TakeBackEntry, type ToldEntry, type UndoPart, type UndoResult, type UndoSaid } from './store'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "One Undo for each act") — the Undo of the team leader's hand acts, run by
 * the floor app's one bar:
 *   a give        over a give (the answer's `backTo`): the row goes back to that person; else the basket is taken back to nobody.
 *                 ONE whole order: its group, every basket at once (the server leaves what changed since, and says so)
 *   a take back   what the server took is given to the person again: each basket by one give, a whole-step give as the whole step
 *   a Start for   its own undo, inside the Undo time (the Undo of a Done for is the scans' own: ./done.ts)
 * Giving and taking back are online only: with no network the bar says it did not go through and stays. Pressed again it is the same
 * Undo (`actKey`, one key for each request of it): the server gives its first answer for what had gone already, and does the rest.
 * Video build PR-12: a give back checks the person as any give does — the skills rule "hold" (409 `override/NOT_QUALIFIED`) or "warn"
 * (409 `refusal/OVERRIDE_REASON_NEEDED`), another team's basket or person. It answers `asks` (leader/give undoAsksOf), and the bar opens
 * the give's own "Do it anyway" (./view/UndoBar); its reason goes into the entry's `passed` (the store's `pass`) and the same Undo goes
 * again (the warn's reason as the API's `overrideReason`: lib/team-hand/requests). Before, it said "Somebody moved this basket after you":
 * a dead end. A refused give wrote nothing, so the same key carries it again with its reason.
 */

/** PR-12: the Undo was held by warnings the team leader may pass. */
export interface UndoAsks {
  readonly kind: 'asks'
  /** The warnings' codes (the bar says them in the floor's words). */
  readonly codes: readonly string[]
  /** A take back's: what is left to give back — the gives that asked; what went, and what changed meanwhile, are out of it. */
  readonly left?: { readonly bundleIds: readonly string[]; readonly wholeSteps: readonly string[] }
  /** How many gives went already (the screens read again). */
  readonly went: number
}
export type HandUndoResult = UndoResult | UndoPart | UndoAsks

/** An entry as the store keeps it: with the key of its one Undo. */
type Kept<Entry> = Entry & { readonly actKey?: string }
const withKey = <T>(request: HandRequest<T>, actKey: string | undefined, part?: string): HandRequest<T> => (actKey ? { ...request, idempotencyKey: part ? `${actKey}.${part}` : actKey } : request)

/** Why an Undo of a give or a take back did not go: somebody changed it after you (any rule's no, a changed version, gone), else it failed. */
export const handUndoSaid = (problem: TaskProblem): UndoSaid => (problem.kind === 'refused' || problem.kind === 'conflict' || problem.kind === 'notFound' ? 'moved' : 'failed')

type KeptQueue = DoneUndoQueue & Pick<FloorQueue, 'takeOut'>

/**
 * Where an act stands that this phone kept: taken out of the queue while it never left (`gone`: it never happened); written by the office
 * (`written`: its own id); between the two it `waits`. One the office refused never happened either.
 */
async function keptStands(queue: KeptQueue, online: boolean, kept: { readonly clientEventId: string; readonly mayBeThere: boolean }): Promise<'gone' | 'waits' | 'lost' | { readonly written: string }> {
  const find = () => queue.getSnapshot().items.find((item) => item.clientEventId === kept.clientEventId)
  if (!kept.mayBeThere && (await queue.takeOut(kept.clientEventId))) return 'gone'
  if (find()?.state === 'waiting' && online) await queue.sync().catch(() => undefined)
  const item = find()
  if (item?.state === 'waiting') return 'waits'
  if (item?.state === 'refused') return 'gone'
  return item?.state === 'recorded' && item.result ? { written: item.result.id } : 'lost'
}

/** A share-out this phone kept: nobody has the baskets yet, or its group is taken back. */
export async function runKeptShareUndo(api: ApiClient, queue: KeptQueue, online: boolean, entry: Kept<GiveEntry>): Promise<HandUndoResult> {
  if (!entry.kept || !entry.group) return 'failed'
  const stands = await keptStands(queue, online, entry.kept)
  if (typeof stands === 'object') return runGiveUndo(api, { ...entry, kept: undefined, group: { ...entry.group, id: stands.written } })
  return stands === 'gone' ? 'undone' : stands === 'waits' ? 'waiting' : 'failed'
}

/** "Will be late" taken back while the office has not answered; the handover note while the next leader has not read it. */
export async function runToldUndo(api: ApiClient, queue: KeptQueue, online: boolean, entry: Kept<ToldEntry>): Promise<UndoResult> {
  let { toldId } = entry
  if (entry.kept) {
    const stands = await keptStands(queue, online, entry.kept)
    if (typeof stands !== 'object') return stands === 'gone' ? 'undone' : stands === 'waits' ? 'waiting' : 'failed'
    toldId = stands.written
  }
  if (toldId === null) return 'failed'
  const path = entry.what === 'late' ? `/production/baskets/late/${seg(toldId)}/take-back` : `/production/baskets/team/handover/${seg(toldId)}/take-back`
  const answer = await floorWrite(api, 'POST', path, { schema: z.unknown(), ...(entry.actKey ? { idempotencyKey: entry.actKey } : {}) })
  if (answer.ok) return 'undone'
  if (answer.problem.kind !== 'refused') return 'failed'
  return answer.problem.code === 'LATE_ANSWERED' ? 'answered' : answer.problem.code === 'NOTE_READ' ? 'read' : 'failed'
}

export async function runGiveUndo(api: ApiClient, entry: Kept<GiveEntry>): Promise<HandUndoResult> {
  if (entry.group) {
    const answer = await sendHand(api, withKey(undoGiveOrderRequest(entry.group.id), entry.actKey))
    if (!answer.ok) {
      const said = handUndoSaid(answer.problem)
      return said === 'moved' && entry.shared ? 'stays' : said
    }
    const { undone, changed } = answer.value
    if (undone.length === 0) return entry.shared ? 'stays' : 'moved'
    // Never "all of it" when one stays: how many came back, and which one did not.
    const { names } = entry.group
    return changed.length === 0 ? 'undone' : { kind: 'part', done: undone.length, stay: changed.length, names: changed.flatMap((id) => (typeof id === 'string' && names?.[id] ? [names[id]] : [])) }
  }
  if (!entry.assignment || !entry.bundleId) return 'failed'
  const answer = entry.backTo
    ? await sendHand(api, withKey(reassignRequest(entry.assignment, entry.backTo, entry.passed), entry.actKey))
    : await sendHand(api, withKey(takeBackRequest({ assignmentId: entry.assignment.id, version: entry.assignment.version, bundleIds: entry.wholeStep ? null : [entry.bundleId] }, entry.passed), entry.actKey))
  if (answer.ok) return 'undone'
  // PR-12: back to who had it is a give to them — the same warnings, the same way on.
  const codes = entry.backTo ? undoAsksOf(answer.problem, entry.passed?.codes ?? []) : null
  return codes ? { kind: 'asks', codes, went: 0 } : handUndoSaid(answer.problem)
}

/**
 * Every basket and whole step goes back to the person it was taken from; `undone` when at least one did (the list is read again and shows the rest).
 * An answer lost on the way: it stops and the bar stays, so Undo pressed again finishes it. PR-12: the gives a warning held (the person
 * lacks the skill …) are `asks` — the rest goes on; ONE "Do it anyway" then asks for all of them, and only they go again.
 */
export async function runTakeBackUndo(api: ApiClient, entry: Kept<Pick<TakeBackEntry, 'workerId' | 'bundleIds' | 'wholeSteps' | 'passed'>>): Promise<HandUndoResult> {
  let undone = 0
  let said: UndoSaid = 'failed'
  const asked = new Set<string>()
  const left = { bundleIds: [] as string[], wholeSteps: [] as string[] }
  const gives = [
    ...entry.bundleIds.map((bundleId) => ({ part: bundleId, left: left.bundleIds, request: withKey(giveBasketRequest(entry.workerId, [bundleId], entry.passed), entry.actKey, bundleId) })),
    ...(entry.wholeSteps ?? []).map((operationId) => ({ part: operationId, left: left.wholeSteps, request: withKey(giveStepRequest(entry.workerId, operationId, entry.passed), entry.actKey, operationId) })),
  ]
  for (const give of gives) {
    const answer = await sendHand(api, give.request)
    if (answerLost(answer)) return 'failed'
    if (answer.ok) {
      undone++
      continue
    }
    const codes = undoAsksOf(answer.problem, entry.passed?.codes ?? [])
    if (!codes) {
      said = handUndoSaid(answer.problem)
      continue
    }
    for (const code of codes) asked.add(code)
    give.left.push(give.part)
  }
  if (asked.size > 0) return { kind: 'asks', codes: [...asked], left, went: undone }
  return undone > 0 ? 'undone' : said
}

/** The Start for the office wrote (or the one this phone kept and the sync recorded since). A START still on the phone: sent first. */
export async function runStartForUndo(api: ApiClient, queue: DoneUndoQueue, online: boolean, entry: Kept<Pick<StartForEntry, 'scanId' | 'kept' | 'expired'>>): Promise<UndoResult> {
  if (entry.expired) return 'lateFor'
  let target = doneTargetOf(entry, queue.getSnapshot().items)
  if (target.kind === 'waiting' && online) {
    await queue.sync().catch(() => undefined)
    target = doneTargetOf(entry, queue.getSnapshot().items)
  }
  if (target.kind === 'waiting') return 'waiting'
  if (target.kind !== 'scan') return 'failed'
  const answer = await sendHand(api, undoStartForRequest(target.scanId, entry.actKey ?? newIdempotencyKey()))
  return answer.ok ? 'undone' : forPersonSaid(doneUndoSaid(answer.problem))
}

/** An Undo of an entry for a person that came too late: the leader's own words (never "ask your team leader"). */
export const forPersonSaid = <Result extends UndoResult>(result: Result): Result | 'lateFor' => (result === 'doneLate' ? 'lateFor' : result)
