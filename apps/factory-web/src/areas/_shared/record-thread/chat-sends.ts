import { isApiError, issuePath } from '../../../lib/api/errors'
import { refusalCode } from './state'

/**
 * owr-s1-5 (5.2, 5.5) — what the office's chat sends say back, pure: the work orders a floor note may go to when the order has several
 * (`400 refusal/PICK_WORK_ORDER`, its `issues` list them: S1-contract § 4), and each refusal as a word key of `record-thread-composer`
 * (`refusal.*`), never the API's English. A voice note's refusals too (`VOICE_TOO_LONG`, the portal's `TOO_MANY_VOICE`).
 */
export interface WorkOrderChoice {
  readonly id: string
  readonly label: string
}

/** The work orders to pick from (each issue that is not the refusal: its path's last part is the id, its message the number). */
export function floorPickOf(error: unknown): WorkOrderChoice[] | null {
  if (refusalCode(error) !== 'PICK_WORK_ORDER' || !isApiError(error)) return null
  const choices = error.issues
    .map((issue) => ({ path: issuePath(issue), label: issue.message ?? '' }))
    .filter((issue) => !issue.path.startsWith('refusal/') && issue.path !== '')
    .map((issue) => ({ id: issue.path.split(/[./]/).pop() ?? '', label: issue.label || issue.path }))
    .filter((choice) => choice.id !== '')
  return choices.length > 0 ? choices : null
}

const SEND_REFUSALS = ['SOLVED', 'CANCELLED', 'ANSWER_NOT_A_PICTURE', 'ANSWER_NOT_FOR_THE_FLOOR', 'ANSWER_NOT_YOURS', 'ANSWER_OTHER_SITE', 'NO_WORK_ORDER', 'WORK_ORDER_OVER', 'FLOOR_PRICE', 'VOICE_TOO_LONG', 'TOO_MANY_VOICE', 'GROUP_DELETED'] as const

/** A refused send as its word key (`refusal.<CODE>`), else the plain "could not be sent". */
export function sendRefusalKey(error: unknown): string {
  const code = refusalCode(error)
  return code && (SEND_REFUSALS as readonly string[]).includes(code) ? `refusal.${code}` : 'refusal.other'
}

/**
 * owr-s1-5 (5.4): owr-s1-2's live `thread.message_deleted` (fields `threadId`, `messageId`, `recordType`, `recordId`) for the thread on
 * screen — the office container reads it again (the record panels' `liveParts` routes no delete).
 */
export function deletedHere(change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }, record: { readonly type: string; readonly id: string }): boolean {
  return change.type === 'thread.message_deleted' && change.fields.recordType === record.type && change.fields.recordId === record.id
}
