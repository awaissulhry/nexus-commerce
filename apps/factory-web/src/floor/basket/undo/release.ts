import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { undoRelease } from '../api'
import type { ReleaseEntry, UndoResult, UndoSaid } from './store'

/**
 * The quick undo of "Passed and release", run by the floor app's one bar: the release this person just made is taken back and the basket
 * stands at Quality again, its ticks kept. Online only: whether the next step has the basket already is known in the office, so nothing
 * is promised without the network. Too late, or taken back already: the bar says who can still do it.
 */
export function releaseUndoSaid(problem: TaskProblem): UndoSaid {
  return problem.kind === 'refused' || problem.kind === 'conflict' || problem.kind === 'notFound' ? 'releaseLate' : 'failed'
}

export async function runReleaseUndo(api: ApiClient, online: boolean, entry: Pick<ReleaseEntry, 'bundleId' | 'releaseId'> & { readonly actKey?: string }): Promise<UndoResult> {
  if (!online) return 'failed'
  const answer = await undoRelease(api, entry.bundleId, { clientEventId: entry.actKey ?? newIdempotencyKey(), releaseId: entry.releaseId })
  return answer.ok ? 'undone' : releaseUndoSaid(answer.problem)
}
