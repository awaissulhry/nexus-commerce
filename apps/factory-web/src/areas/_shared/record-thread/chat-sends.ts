import { refusalCode } from './state'

/**
 * What the office's chat sends say back, pure: whether the order's work moved since the page was read (it is read again, and the box asks), and
 * each refusal as a word key of `record-thread-composer` (`refusal.*`), never the API's English — a voice message's refusals too.
 */
/** The order's work is not as the page read it: several run now and none was named, or the one named takes no new note, or none runs. */
export const floorMoved = (error: unknown): boolean => ['PICK_WORK_ORDER', 'NO_WORK_ORDER', 'WORK_ORDER_OVER', 'BASKET_GONE'].includes(refusalCode(error) ?? '')

const SEND_REFUSALS = ['SOLVED', 'CANCELLED', 'ANSWER_NOT_A_PICTURE', 'ANSWER_NOT_FOR_THE_FLOOR', 'ANSWER_NOT_YOURS', 'ANSWER_OTHER_SITE', 'NO_WORK_ORDER', 'WORK_ORDER_OVER', 'FLOOR_PRICE', 'FLOOR_FILE_STAYS', 'VOICE_TOO_LONG', 'TOO_MANY_VOICE', 'GROUP_DELETED'] as const

/** A refused send as its word key (`refusal.<CODE>`), else the plain "could not be sent". */
export function sendRefusalKey(error: unknown): string {
  const code = refusalCode(error)
  return code && (SEND_REFUSALS as readonly string[]).includes(code) ? `refusal.${code}` : 'refusal.other'
}

/** THIS sent order was made an order: its open chat reads again, and says where the talk goes on. */
export function orderMadeHere(change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }, record: { readonly type: string; readonly id: string }): boolean {
  return change.type === 'portal_order_request.accepted' && record.type === 'PortalOrderRequest' && change.fields.requestId === record.id
}

/**
 * owr-s1-5 (5.4): owr-s1-2's live `thread.message_deleted` (fields `threadId`, `messageId`, `recordType`, `recordId`) for the thread on
 * screen — the office container reads it again (the record panels' `liveParts` routes no delete).
 */
export function deletedHere(change: { readonly type: string; readonly fields: Readonly<Record<string, unknown>> }, record: { readonly type: string; readonly id: string }): boolean {
  return change.type === 'thread.message_deleted' && change.fields.recordType === record.type && change.fields.recordId === record.id
}
