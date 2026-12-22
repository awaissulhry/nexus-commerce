import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../lib/api/client'
import { namedWarnings, shareOutRequest, stoppedBasketsOf, type SharedOut, type StoppedBasket } from '../../../lib/team-hand/give-many'
import { SKILL_WARN } from '../../../lib/team-hand/requests'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { onlineFirst, type KeepsActions } from '../../queue/online-first'
import { taskProblemOf, type TaskProblem } from '../../tasks/shared/task-api'
import { GIVE_WARNINGS, giveWarningWords } from '../give'
import { SHARE_KIND, type pressOf } from './model'

/**
 * Baskets shared out from the leader's phone: Production's one command for it (lib/team-hand/give-many.ts), online first, kept in the phone's
 * queue with no network. A press that was asked something ("Do it anyway") goes online only: nobody answers for a leader who is not there.
 */
export type ShareAnswer =
  | { readonly ok: true; readonly value: SharedOut }
  | { readonly ok: false; readonly problem: TaskProblem; readonly stopped: readonly StoppedBasket[] | null; /** What may be passed with a reason, each with its person; null: nothing of that kind. */ readonly warnings: (say: (key: string) => string) => OverrideWarning[] | null }

type Press = ReturnType<typeof pressOf>
const PASSABLE: readonly string[] = [...GIVE_WARNINGS, SKILL_WARN]

async function send(api: ApiClient, press: Press, override: OverrideInput | null, idempotencyKey: string): Promise<ShareAnswer> {
  const request = shareOutRequest(press.gives, { passOn: press.passOn }, override)
  try {
    await api.get('/auth/csrf')
    return { ok: true, value: await api.request(request.method, request.path, { body: request.body, schema: request.schema, idempotencyKey }) }
  } catch (error) {
    const problem = taskProblemOf(error)
    const codes = problem.kind === 'refused' || problem.kind === 'conflict' ? (problem.warnings ?? []).map((warning) => warning.code) : []
    return {
      ok: false,
      problem,
      stopped: stoppedBasketsOf(error),
      warnings: (say) => (codes.length > 0 && codes.every((code) => PASSABLE.includes(code)) ? namedWarnings(error, codes.map((code) => ({ code, words: giveWarningWords(code, say) }))) : null),
    }
  }
}

export const shareOut = (api: ApiClient, queue: KeepsActions, online: boolean, press: Press, clientEventId: string) =>
  onlineFirst(queue, { online, kind: SHARE_KIND, clientEventId, payload: { gives: press.gives, ...(press.passOn.length > 0 ? { passOn: press.passOn } : {}) }, attempt: (key) => send(api, press, null, key) })

export const shareOutAnyway = (api: ApiClient, press: Press, override: OverrideInput, clientEventId: string): Promise<ShareAnswer> => send(api, press, override, clientEventId)
