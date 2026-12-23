import type { ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { undoLost } from '../../../lib/undo/model'
import { fetchWaitingAnswers, sendAnswers, type Answer } from './api'
import { secondsOf } from './model'

/**
 * One press of answers, and what became of it, said only when it is known. The server keeps the answers and gives them to the factory by itself,
 * so "it did not go" is said only when the server says no, or says that it has none of them:
 *
 *   went       the server has them (some may be refused: `why`); Undo stands `seconds`
 *   no         the server refused, in its words (null: it answered without any); the next press is a new one
 *   not        no answer came, and the server has none of them: nothing went; the same press again is safe
 *   unknown    no answer came and the server cannot be asked: the same press again is safe (its key is the same)
 */
export type Sent =
  | { readonly state: 'went'; readonly holds: readonly { readonly requestId: string; readonly holdId: string }[]; readonly seconds: number | null; readonly why: string | null; readonly failed: number }
  | { readonly state: 'no'; readonly why: string | null }
  | { readonly state: 'not' }
  | { readonly state: 'unknown' }

export async function sendOnce(api: ApiClient, answers: readonly Answer[], key: string): Promise<Sent> {
  try {
    const read = await sendAnswers(api, answers, key)
    const holds = read.rows.flatMap((row) => (row.held && row.holdId !== null ? [{ requestId: row.requestId, holdId: row.holdId }] : []))
    const why = read.rows.find((row) => !row.held)?.refusal?.message ?? null
    return holds.length > 0 ? { state: 'went', holds, seconds: read.undoSeconds, why, failed: answers.length - holds.length } : { state: 'no', why }
  } catch (error) {
    if (!undoLost(error)) return { state: 'no', why: isApiError(error) && error.kind === 'forbidden' ? error.message : null }
  }
  try {
    const { items } = await fetchWaitingAnswers(api)
    const kept = items.filter((item) => item.mine && answers.some((answer) => answer.requestId === item.requestId && answer.decision === item.decision))
    if (kept.length === 0) return { state: 'not' }
    return { state: 'went', holds: kept.map((item) => ({ requestId: item.requestId, holdId: item.holdId })), seconds: secondsOf(kept), why: null, failed: answers.length - kept.length }
  } catch {
    return { state: 'unknown' }
  }
}
