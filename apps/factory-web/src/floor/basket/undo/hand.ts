import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { giveBasketRequest, giveStepRequest, reassignRequest, takeBackRequest, undoGiveOrderRequest, undoStartForRequest, type HandRequest } from '../../../lib/team-hand/requests'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { answerLost, sendHand } from '../api'
import type { DoneUndoQueue } from './done'
import { doneTargetOf, doneUndoSaid, type GiveEntry, type StartForEntry, type TakeBackEntry, type UndoResult, type UndoSaid } from './store'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "One Undo for each act") — the Undo of the team leader's hand acts, run by
 * the floor app's one bar:
 *   a give        over a give (the answer's `backTo`): the row goes back to that person; else the basket is taken back to nobody.
 *                 ONE whole order: its group, every basket at once (the server leaves what changed since, and says so)
 *   a take back   what the server took is given to the person again: each basket by one give, a whole-step give as the whole step
 *   a Start for   its own undo, inside the Undo time (the Undo of a Done for is the scans' own: ./done.ts)
 * Giving and taking back are online only: with no network the bar says it did not go through and stays. Pressed again it is the same
 * Undo (`actKey`, one key for each request of it): the server gives its first answer for what had gone already, and does the rest.
 */
/** An entry as the store keeps it: with the key of its one Undo. */
type Kept<Entry> = Entry & { readonly actKey?: string }
const withKey = <T>(request: HandRequest<T>, actKey: string | undefined, part?: string): HandRequest<T> => (actKey ? { ...request, idempotencyKey: part ? `${actKey}.${part}` : actKey } : request)

/** Why an Undo of a give or a take back did not go: somebody changed it after you (any rule's no, a changed version, gone), else it failed. */
export const handUndoSaid = (problem: TaskProblem): UndoSaid => (problem.kind === 'refused' || problem.kind === 'conflict' || problem.kind === 'notFound' ? 'moved' : 'failed')

export async function runGiveUndo(api: ApiClient, entry: Kept<GiveEntry>): Promise<UndoResult> {
  if (entry.group) {
    const answer = await sendHand(api, withKey(undoGiveOrderRequest(entry.group.id), entry.actKey))
    if (!answer.ok) return handUndoSaid(answer.problem)
    return answer.value.undone.length > 0 ? 'undone' : 'moved'
  }
  if (!entry.assignment || !entry.bundleId) return 'failed'
  const answer = entry.backTo
    ? await sendHand(api, withKey(reassignRequest(entry.assignment, entry.backTo, entry.passed), entry.actKey))
    : await sendHand(api, withKey(takeBackRequest({ assignmentId: entry.assignment.id, version: entry.assignment.version, bundleIds: [entry.bundleId] }, entry.passed), entry.actKey))
  return answer.ok ? 'undone' : handUndoSaid(answer.problem)
}

/**
 * Every basket and whole step goes back to the person it was taken from; `undone` when at least one did (the list is read again and shows the rest).
 * An answer lost on the way: it stops and the bar stays, so Undo pressed again finishes it.
 */
export async function runTakeBackUndo(api: ApiClient, entry: Kept<Pick<TakeBackEntry, 'workerId' | 'bundleIds' | 'wholeSteps' | 'passed'>>): Promise<UndoResult> {
  let undone = 0
  let said: UndoSaid = 'failed'
  const gives = [
    ...entry.bundleIds.map((bundleId) => withKey(giveBasketRequest(entry.workerId, [bundleId], entry.passed), entry.actKey, bundleId)),
    ...(entry.wholeSteps ?? []).map((operationId) => withKey(giveStepRequest(entry.workerId, operationId, entry.passed), entry.actKey, operationId)),
  ]
  for (const give of gives) {
    const answer = await sendHand(api, give)
    if (answerLost(answer)) return 'failed'
    if (answer.ok) undone++
    else said = handUndoSaid(answer.problem)
  }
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
