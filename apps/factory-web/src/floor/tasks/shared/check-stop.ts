import { CHECK_ISSUE } from '@nexus/factory-domain/core/overrides'
import type { ApiClient, HttpMethod } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { taskProblemOf, type TaskOutcome, type TaskProblem, type WriteOptions } from './task-api'

/**
 * owr-ov-c5c6-web (lane BUILD-C; the override kit after owr-ov-c6): a stop that may be passed, but not by THIS person (no right), comes
 * back as 409 `check/<CODE>` where it was `refusal/<CODE>` before (MIXED_SHRINKAGE, LOT_HELD, LOT_NOT_USABLE, ROLL_REJECTED,
 * CELL_ALL_CUT …). task-api reads `refusal/`, `checks/` and `override/` only, so a `check/` became a "changed meanwhile" conflict. Here it
 * is the rule's refusal again, with its code: the screen says the SAME words as for `refusal/<CODE>` (a hard stop for this person).
 */
const CHECK_CODE = /^[A-Z][A-Z0-9_]*$/

export function stopProblemOf(error: unknown): TaskProblem {
  const problem = taskProblemOf(error)
  if (problem.kind !== 'conflict' || !isApiError(error)) return problem
  for (const issue of error.issues) {
    const path = issuePath(issue)
    const code = path.startsWith(CHECK_ISSUE) ? path.slice(CHECK_ISSUE.length) : ''
    if (CHECK_CODE.test(code)) return { kind: 'refused', code, message: issue.message ?? '', fix: null }
  }
  return problem
}

/** task-api's floorWrite (CSRF cookie first, an Idempotency-Key always), with a `check/<CODE>` read as the rule's refusal. */
export async function floorWriteStops<T>(api: ApiClient, method: Exclude<HttpMethod, 'GET'>, path: string, options: WriteOptions<T>): Promise<TaskOutcome<T>> {
  try {
    await api.get('/auth/csrf')
    const value = await api.request(method, path, { body: options.body ?? {}, schema: options.schema, idempotencyKey: options.idempotencyKey ?? newIdempotencyKey() })
    return { ok: true, value }
  } catch (error) {
    return { ok: false, problem: stopProblemOf(error) }
  }
}
